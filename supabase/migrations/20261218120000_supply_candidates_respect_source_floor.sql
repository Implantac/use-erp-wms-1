-- Mantém a decisão de abastecimento alinhada ao motor de reposição: saldo
-- apresentado como cedível não pode consumir o estoque de proteção da origem.
CREATE OR REPLACE FUNCTION public.supply_candidates(p_supply_request_id uuid)
RETURNS TABLE (
  source_kind text,
  company_id uuid,
  company_name text,
  branch_id uuid,
  branch_name text,
  quantity numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_req public.supply_requests%ROWTYPE;
  v_root uuid;
BEGIN
  SELECT * INTO v_req FROM public.supply_requests WHERE id = p_supply_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitação não encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (
    public.is_system_admin(auth.uid())
    OR public.get_user_company_id(auth.uid()) = v_req.company_id
    OR public.is_group_manager(v_req.company_id)
  ) THEN
    RAISE EXCEPTION 'Sem acesso a esta solicitação' USING ERRCODE = '42501';
  END IF;
  v_root := public.company_group_root(v_req.company_id);

  RETURN QUERY
  -- CDs podem ceder todo o disponível. Lojas preservam o próprio nível-alvo
  -- ativo; sem política, mantêm metade do disponível como margem conservadora.
  SELECT
    CASE WHEN b.tipo = 'cd' THEN 'CD' ELSE 'LOJA' END,
    b.company_id, c.name, b.id, b.name,
    CASE
      WHEN b.tipo = 'cd' THEN GREATEST(0, COALESCE(SUM(sb.quantity - sb.reserved_qty), 0))::numeric
      ELSE GREATEST(
        0,
        COALESCE(SUM(sb.quantity - sb.reserved_qty), 0)
          - COALESCE(NULLIF(policy.keep_qty, 0), COALESCE(SUM(sb.quantity - sb.reserved_qty), 0) * 0.5)
      )::numeric
    END
  FROM public.branches b
  JOIN public.companies c ON c.id = b.company_id
  JOIN public.products p ON p.company_id = b.company_id AND p.code = v_req.product_code
  LEFT JOIN public.stock_balances sb
    ON sb.company_id = b.company_id AND sb.branch_id = b.id AND sb.product_id = p.id
  LEFT JOIN LATERAL (
    SELECT GREATEST(COALESCE(MAX(rp.max_stock), 0), COALESCE(MAX(rp.min_stock), 0)) AS keep_qty
    FROM public.replenishment_policies rp
    WHERE rp.company_id = b.company_id AND rp.branch_id = b.id
      AND rp.product_id = p.id AND rp.is_active
  ) policy ON true
  WHERE b.company_id = v_req.company_id
    AND b.id <> v_req.requester_branch_id
    AND COALESCE(b.is_active, true)
  GROUP BY b.tipo, b.company_id, c.name, b.id, b.name, policy.keep_qty

  UNION ALL

  -- Fábrica (empresa-raiz do grupo): todo o disponível, sem retenção de Loja.
  SELECT
    'FABRICA',
    b.company_id, c.name, b.id, b.name,
    GREATEST(0, COALESCE(SUM(sb.quantity - sb.reserved_qty), 0))::numeric
  FROM public.branches b
  JOIN public.companies c ON c.id = b.company_id
  JOIN public.products p ON p.company_id = b.company_id AND p.code = v_req.product_code
  LEFT JOIN public.stock_balances sb
    ON sb.company_id = b.company_id AND sb.branch_id = b.id AND sb.product_id = p.id
  WHERE v_root IS NOT NULL AND v_root <> v_req.company_id
    AND b.company_id = v_root
    AND COALESCE(b.is_active, true)
  GROUP BY b.company_id, c.name, b.id, b.name;
END;
$$;

CREATE OR REPLACE FUNCTION public.decide_supply_request(
  p_supply_request_id uuid,
  p_source_kind text,
  p_source_branch_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_req public.supply_requests%ROWTYPE;
  v_source public.branches%ROWTYPE;
  v_root uuid;
  v_root_product public.products%ROWTYPE;
  v_transfer_id uuid;
  v_inter_id uuid;
  v_source_total numeric := 0;
  v_source_keep numeric := 0;
  v_source_eligible numeric := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sessão não identificada' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_req FROM public.supply_requests
  WHERE id = p_supply_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitação não encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF v_req.status <> 'PENDENTE' THEN
    RAISE EXCEPTION 'Solicitação já decidida (%)', v_req.status USING ERRCODE = '55000';
  END IF;
  IF NOT public.is_group_manager(v_req.company_id) THEN
    RAISE EXCEPTION 'A análise de abastecimento é decisão do gestor/almoxarifado'
      USING ERRCODE = '42501';
  END IF;

  IF p_source_kind = 'REJEITAR' THEN
    UPDATE public.supply_requests
    SET status = 'REJEITADA', decided_by = auth.uid(), decided_at = now()
    WHERE id = v_req.id;
    RETURN jsonb_build_object('id', v_req.id, 'status', 'REJEITADA');
  END IF;

  IF p_source_kind NOT IN ('LOJA', 'CD', 'FABRICA') THEN
    RAISE EXCEPTION 'Origem inválida: %', p_source_kind USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_source FROM public.branches WHERE id = p_source_branch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unidade de origem não encontrada' USING ERRCODE = 'P0002';
  END IF;
  v_root := public.company_group_root(v_req.company_id);

  IF p_source_kind IN ('LOJA', 'CD') THEN
    IF v_source.company_id <> v_req.company_id THEN
      RAISE EXCEPTION 'Origem % precisa ser unidade da mesma empresa', p_source_kind
        USING ERRCODE = '22023';
    END IF;
    IF v_source.id = v_req.requester_branch_id THEN
      RAISE EXCEPTION 'Origem e destino devem ser unidades diferentes'
        USING ERRCODE = '22023';
    END IF;

    -- Revalida no momento da decisão e bloqueia as linhas de saldo durante
    -- esta transação. Loja preserva a política ativa; sem política, metade.
    PERFORM 1 FROM public.stock_balances sb
      WHERE sb.company_id = v_source.company_id AND sb.branch_id = v_source.id
        AND sb.product_id = v_req.product_id
      FOR UPDATE;
    SELECT GREATEST(0, COALESCE(SUM(sb.quantity - sb.reserved_qty), 0))
      INTO v_source_total
      FROM public.stock_balances sb
     WHERE sb.company_id = v_source.company_id AND sb.branch_id = v_source.id
       AND sb.product_id = v_req.product_id;
    IF p_source_kind = 'LOJA' THEN
      SELECT GREATEST(COALESCE(MAX(rp.max_stock), 0), COALESCE(MAX(rp.min_stock), 0))
        INTO v_source_keep
        FROM public.replenishment_policies rp
       WHERE rp.company_id = v_source.company_id AND rp.branch_id = v_source.id
         AND rp.product_id = v_req.product_id AND rp.is_active;
      IF v_source_keep <= 0 THEN
        v_source_keep := v_source_total * 0.5;
      END IF;
    END IF;
    v_source_eligible := GREATEST(0, v_source_total - v_source_keep);
    IF v_source_eligible < v_req.quantity THEN
      RAISE EXCEPTION 'Saldo cedível insuficiente na origem: disponível %, solicitado %',
        v_source_eligible, v_req.quantity USING ERRCODE = '23514';
    END IF;

    -- Mesmo caminho da RPC oficial de transferências: cria transferência
    -- aprovada somente após revalidar saldo cedível.
    PERFORM set_config('app.stock_transfer_rpc', 'on', true);
    INSERT INTO public.stock_transfer_orders (
      company_id, origin_unit_id, destination_unit_id, current_status,
      requested_by, notes
    ) VALUES (
      v_req.company_id, v_source.id, v_req.requester_branch_id, 'SUGERIDA',
      v_req.created_by,
      'Abastecimento ' || v_req.id::text || ' — origem definida na análise ('
        || p_source_kind || ')'
    ) RETURNING id INTO v_transfer_id;
    INSERT INTO public.stock_transfer_items (transfer_id, product_id, requested_qty)
    VALUES (v_transfer_id, v_req.product_id, v_req.quantity);
    INSERT INTO public.stock_transfer_workflow_logs (transfer_id, user_id, status, notes)
    VALUES (v_transfer_id, v_req.created_by, 'SUGERIDA',
            'Solicitação → de abastecimento');
    UPDATE public.stock_transfer_orders
    SET current_status = 'APROVADA'
    WHERE id = v_transfer_id;
    INSERT INTO public.stock_transfer_workflow_logs (transfer_id, user_id, status, notes)
    VALUES (v_transfer_id, auth.uid(), 'APROVADA',
            'Aprovada na análise de abastecimento (origem: ' || v_source.name || ')');

    UPDATE public.supply_requests
    SET status = 'ATENDIDA', decided_source_kind = p_source_kind,
        decided_source_company_id = v_source.company_id,
        decided_source_branch_id = v_source.id,
        transfer_order_id = v_transfer_id,
        decided_by = auth.uid(), decided_at = now()
    WHERE id = v_req.id;
    RETURN jsonb_build_object('id', v_req.id, 'status', 'ATENDIDA',
                              'transfer_order_id', v_transfer_id);
  END IF;

  -- FÁBRICA: vira solicitação intercompany para a fila do gestor da indústria.
  IF v_root IS NULL OR v_root = v_req.company_id OR v_source.company_id <> v_root THEN
    RAISE EXCEPTION 'Origem FÁBRICA precisa ser unidade da empresa-raiz do grupo'
      USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_root_product FROM public.products
  WHERE company_id = v_root AND code = v_req.product_code LIMIT 1;

  INSERT INTO public.intercompany_replenishment_requests (
    group_root_company_id, requesting_company_id, requesting_branch_id,
    product_id, product_code, product_name, unit, quantity, notes, created_by
  )
  SELECT
    v_root, v_req.company_id, v_req.requester_branch_id,
    v_req.product_id, v_req.product_code, v_req.product_name,
    COALESCE(v_root_product.unit, 'un'), v_req.quantity,
    'Abastecimento ' || v_req.id::text || ' — origem definida na análise (FÁBRICA: '
      || v_source.name || ')',
    auth.uid()
  RETURNING id INTO v_inter_id;

  UPDATE public.supply_requests
  SET status = 'ATENDIDA', decided_source_kind = 'FABRICA',
      decided_source_company_id = v_source.company_id,
      decided_source_branch_id = v_source.id,
      intercompany_request_id = v_inter_id,
      decided_by = auth.uid(), decided_at = now()
  WHERE id = v_req.id;
  RETURN jsonb_build_object('id', v_req.id, 'status', 'ATENDIDA',
                            'intercompany_request_id', v_inter_id);
END;
$$;
