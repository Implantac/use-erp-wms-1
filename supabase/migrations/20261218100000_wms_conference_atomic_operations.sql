-- Conferência WMS: gravações transacionais, isolamento por tenant e scans idempotentes.
-- A UI não deve implementar incremento por read/modify/write: scanners simultâneos
-- precisam serializar no banco para que nenhuma unidade seja perdida.

CREATE TABLE IF NOT EXISTS public.wms_conference_scan_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  conference_id uuid NOT NULL REFERENCES public.wms_conference_records(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.wms_conference_items(id) ON DELETE CASCADE,
  scan_key uuid NOT NULL,
  barcode text NOT NULL,
  response jsonb NOT NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, scan_key)
);

CREATE INDEX IF NOT EXISTS idx_wms_conference_scan_events_conference
  ON public.wms_conference_scan_events(company_id, conference_id, created_at DESC);

ALTER TABLE public.wms_conference_scan_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.wms_conference_scan_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_wms_conference(
  _conference_number text,
  _reference_type text,
  _reference_number text,
  _conference_type text,
  _operator text,
  _items jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company uuid;
  v_conference_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'manager')
    OR public.has_role(auth.uid(), 'operator')
  ) THEN
    RAISE EXCEPTION 'Sem permissão para criar conferências WMS' USING ERRCODE = '42501';
  END IF;

  v_company := public.get_user_company_id(auth.uid());
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'Usuário sem empresa vinculada' USING ERRCODE = '42501';
  END IF;

  IF NULLIF(btrim(_conference_number), '') IS NULL
     OR NULLIF(btrim(_reference_type), '') IS NULL
     OR _conference_type NOT IN ('normal', 'blind')
     OR COALESCE(jsonb_typeof(_items), '') <> 'array'
     OR jsonb_array_length(_items) = 0 THEN
    RAISE EXCEPTION 'Dados da conferência inválidos';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(_items) AS item(
      product_code text,
      product_name text,
      expected_qty numeric,
      barcode text
    )
    WHERE NULLIF(btrim(item.product_code), '') IS NULL
       OR NULLIF(btrim(item.product_name), '') IS NULL
       OR item.expected_qty IS NULL
       OR item.expected_qty <= 0
  ) THEN
    RAISE EXCEPTION 'Todos os itens precisam de código, descrição e quantidade esperada maior que zero';
  END IF;

  INSERT INTO public.wms_conference_records (
    company_id, conference_number, reference_type, reference_number,
    conference_type, operator, total_items, status
  ) VALUES (
    v_company, btrim(_conference_number), btrim(_reference_type),
    NULLIF(btrim(COALESCE(_reference_number, '')), ''),
    _conference_type, NULLIF(btrim(COALESCE(_operator, '')), ''),
    jsonb_array_length(_items), 'pending'
  ) RETURNING id INTO v_conference_id;

  INSERT INTO public.wms_conference_items (
    company_id, conference_id, product_code, product_name,
    expected_qty, checked_qty, barcode, status
  )
  SELECT v_company, v_conference_id, btrim(item.product_code), btrim(item.product_name),
         item.expected_qty, 0, NULLIF(btrim(item.barcode), ''), 'pending'
  FROM jsonb_to_recordset(_items) AS item(
    product_code text,
    product_name text,
    expected_qty numeric,
    barcode text
  );

  RETURN v_conference_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.scan_wms_conference_item(
  _conference_id uuid,
  _barcode text,
  _scan_key uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company uuid;
  v_conf public.wms_conference_records%ROWTYPE;
  v_item public.wms_conference_items%ROWTYPE;
  v_previous public.wms_conference_scan_events%ROWTYPE;
  v_new_qty numeric;
  v_new_status text;
  v_response jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'manager')
    OR public.has_role(auth.uid(), 'operator')
  ) THEN
    RAISE EXCEPTION 'Sem permissão para conferir itens WMS' USING ERRCODE = '42501';
  END IF;
  v_company := public.get_user_company_id(auth.uid());
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'Usuário sem empresa vinculada' USING ERRCODE = '42501';
  END IF;
  IF _scan_key IS NULL OR NULLIF(btrim(_barcode), '') IS NULL THEN
    RAISE EXCEPTION 'Código e chave da leitura são obrigatórios';
  END IF;

  -- Serializa tentativas/retries com a mesma chave inclusive entre conexões.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_company::text || ':' || _scan_key::text, 0));
  SELECT * INTO v_previous
    FROM public.wms_conference_scan_events
   WHERE company_id = v_company AND scan_key = _scan_key;
  IF FOUND THEN
    IF v_previous.conference_id <> _conference_id OR v_previous.barcode <> btrim(_barcode) THEN
      RAISE EXCEPTION 'A chave desta leitura já foi usada para outra operação';
    END IF;
    RETURN v_previous.response || jsonb_build_object('idempotent_replay', true);
  END IF;

  SELECT * INTO v_conf
    FROM public.wms_conference_records
   WHERE id = _conference_id AND company_id = v_company
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conferência não encontrada para esta empresa' USING ERRCODE = '42501';
  END IF;
  IF v_conf.status NOT IN ('pending', 'in_progress') THEN
    RAISE EXCEPTION 'A conferência não está aberta para leituras';
  END IF;

  SELECT * INTO v_item
    FROM public.wms_conference_items
   WHERE conference_id = _conference_id
     AND company_id = v_company
     AND (barcode = btrim(_barcode) OR product_code = btrim(_barcode))
   ORDER BY (barcode = btrim(_barcode)) DESC, id
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Código não pertence a esta conferência';
  END IF;
  IF v_item.status = 'checked' AND v_item.checked_qty >= v_item.expected_qty THEN
    RAISE EXCEPTION 'Item já totalmente conferido (%/%).', v_item.checked_qty, v_item.expected_qty;
  END IF;

  v_new_qty := COALESCE(v_item.checked_qty, 0) + 1;
  v_new_status := CASE WHEN v_new_qty >= v_item.expected_qty THEN 'checked' ELSE 'pending' END;
  UPDATE public.wms_conference_items
     SET checked_qty = v_new_qty,
         status = v_new_status,
         checked_at = CASE WHEN v_new_status = 'checked' THEN now() ELSE NULL END
   WHERE id = v_item.id
   RETURNING * INTO v_item;

  v_response := jsonb_build_object(
    'success', true,
    'idempotent_replay', false,
    'item', jsonb_build_object(
      'id', v_item.id,
      'product_code', v_item.product_code,
      'product_name', v_item.product_name,
      'expected_qty', v_item.expected_qty,
      'checked_qty', v_item.checked_qty,
      'divergence', v_item.divergence,
      'barcode', v_item.barcode,
      'status', v_item.status
    )
  );

  INSERT INTO public.wms_conference_scan_events (
    company_id, conference_id, item_id, scan_key, barcode, response
  ) VALUES (
    v_company, _conference_id, v_item.id, _scan_key, btrim(_barcode), v_response
  );

  RETURN v_response;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_wms_conference_item_quantity(
  _item_id uuid,
  _checked_qty numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company uuid;
  v_conference_id uuid;
  v_conf public.wms_conference_records%ROWTYPE;
  v_item public.wms_conference_items%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'manager')
    OR public.has_role(auth.uid(), 'operator')
  ) THEN
    RAISE EXCEPTION 'Sem permissão para ajustar conferências WMS' USING ERRCODE = '42501';
  END IF;
  v_company := public.get_user_company_id(auth.uid());
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'Usuário sem empresa vinculada' USING ERRCODE = '42501';
  END IF;
  IF _checked_qty IS NULL OR _checked_qty < 0 THEN
    RAISE EXCEPTION 'A quantidade conferida não pode ser negativa';
  END IF;

  SELECT conference_id INTO v_conference_id
    FROM public.wms_conference_items
   WHERE id = _item_id AND company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item não encontrado para esta empresa' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_conf
    FROM public.wms_conference_records
   WHERE id = v_conference_id AND company_id = v_company
   FOR UPDATE;
  IF NOT FOUND OR v_conf.status NOT IN ('pending', 'in_progress') THEN
    RAISE EXCEPTION 'A conferência não está aberta para ajustes';
  END IF;

  UPDATE public.wms_conference_items
     SET checked_qty = _checked_qty,
         status = 'checked',
         checked_at = now()
   WHERE id = _item_id AND conference_id = v_conference_id AND company_id = v_company
   RETURNING * INTO v_item;

  RETURN jsonb_build_object(
    'id', v_item.id,
    'checked_qty', v_item.checked_qty,
    'expected_qty', v_item.expected_qty,
    'divergence', v_item.divergence,
    'status', v_item.status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_wms_conference(_conference_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company uuid;
  v_conf public.wms_conference_records%ROWTYPE;
  v_total integer;
  v_checked integer;
  v_divergences integer;
  v_status text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'manager')
    OR public.has_role(auth.uid(), 'operator')
  ) THEN
    RAISE EXCEPTION 'Sem permissão para concluir conferências WMS' USING ERRCODE = '42501';
  END IF;
  v_company := public.get_user_company_id(auth.uid());
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'Usuário sem empresa vinculada' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_conf
    FROM public.wms_conference_records
   WHERE id = _conference_id AND company_id = v_company
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conferência não encontrada para esta empresa' USING ERRCODE = '42501';
  END IF;
  IF v_conf.status NOT IN ('pending', 'in_progress') THEN
    RAISE EXCEPTION 'A conferência não está aberta';
  END IF;

  SELECT count(*)::integer,
         count(*) FILTER (WHERE status = 'checked')::integer,
         count(*) FILTER (WHERE status = 'checked' AND divergence <> 0)::integer
    INTO v_total, v_checked, v_divergences
    FROM public.wms_conference_items
   WHERE conference_id = _conference_id AND company_id = v_company;
  IF v_total = 0 THEN
    RAISE EXCEPTION 'Não é possível concluir uma conferência sem itens';
  END IF;
  IF v_checked <> v_total THEN
    RAISE EXCEPTION 'Há % item(ns) pendente(s); confira todos antes de concluir', v_total - v_checked;
  END IF;

  v_status := CASE WHEN v_divergences > 0 THEN 'divergence' ELSE 'completed' END;
  UPDATE public.wms_conference_records
     SET status = v_status,
         completed_at = now(),
         checked_items = v_checked,
         divergences = v_divergences,
         updated_at = now()
   WHERE id = _conference_id AND company_id = v_company;

  RETURN jsonb_build_object(
    'conference_id', _conference_id,
    'status', v_status,
    'checked_items', v_checked,
    'divergences', v_divergences
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_wms_conference(text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.scan_wms_conference_item(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_wms_conference_item_quantity(uuid, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_wms_conference(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_wms_conference(text, text, text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.scan_wms_conference_item(uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_wms_conference_item_quantity(uuid, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_wms_conference(uuid) TO authenticated;

-- A conferência concluída e o lançamento no ledger são etapas diferentes.
-- Guardar o recibo do lançamento permite retry seguro após timeout e também
-- impede lançamentos duplicados sob chamadas concorrentes.
ALTER TABLE public.wms_conference_records
  ADD COLUMN IF NOT EXISTS ledger_finalized_at timestamptz,
  ADD COLUMN IF NOT EXISTS ledger_items_count integer;

CREATE OR REPLACE FUNCTION public.finalize_receiving_conference(_conference_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conf public.wms_conference_records%ROWTYPE;
  v_recv public.wms_receiving_orders%ROWTYPE;
  v_company uuid;
  v_missing integer;
  v_total integer;
  v_checked integer;
  v_inserted integer := 0;
  v_item record;
  v_lot public.stock_lots%ROWTYPE;
  v_lot_id uuid;
  v_supplier_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'manager')
    OR public.has_role(auth.uid(), 'operator')
  ) THEN
    RAISE EXCEPTION 'Sem permissão para lançar recebimento no ledger' USING ERRCODE = '42501';
  END IF;

  v_company := public.get_user_company_id(auth.uid());
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'Usuário sem empresa vinculada' USING ERRCODE = '42501';
  END IF;

  -- O lock do registro pai serializa finalizações e leituras/ajustes da conferência.
  SELECT * INTO v_conf
    FROM public.wms_conference_records
   WHERE id = _conference_id AND company_id = v_company
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conferência % não encontrada para esta empresa', _conference_id USING ERRCODE = '42501';
  END IF;
  IF v_conf.reference_type <> 'receiving' THEN
    RAISE EXCEPTION 'Conferência não é de recebimento (tipo: %)', v_conf.reference_type;
  END IF;

  IF v_conf.ledger_finalized_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'conference_id', _conference_id,
      'items_ledgered', COALESCE(v_conf.ledger_items_count, 0),
      'receiving_order_id', v_conf.reference_id,
      'already_finalized', true
    );
  END IF;

  SELECT count(*)::integer,
         count(*) FILTER (WHERE status = 'checked')::integer
    INTO v_total, v_checked
    FROM public.wms_conference_items
   WHERE conference_id = _conference_id AND company_id = v_company;
  IF v_total = 0 THEN
    RAISE EXCEPTION 'Não é possível lançar uma conferência sem itens';
  END IF;
  IF v_checked <> v_total THEN
    RAISE EXCEPTION 'Há % item(ns) pendente(s); confira todos antes de lançar no ledger', v_total - v_checked;
  END IF;

  SELECT count(*)::integer INTO v_missing
    FROM public.wms_conference_items
   WHERE conference_id = _conference_id
     AND company_id = v_company
     AND checked_qty > 0
     AND product_id IS NULL;
  IF v_missing > 0 THEN
    RAISE EXCEPTION 'Existem % item(ns) conferido(s) sem produto vinculado. Vincule antes de finalizar.', v_missing;
  END IF;

  IF v_conf.reference_id IS NOT NULL THEN
    SELECT * INTO v_recv
      FROM public.wms_receiving_orders
     WHERE id = v_conf.reference_id AND company_id = v_company
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Ordem de recebimento vinculada não encontrada para esta empresa' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_recv.id IS NOT NULL AND NULLIF(btrim(COALESCE(v_recv.supplier, '')), '') IS NOT NULL THEN
    SELECT id INTO v_supplier_id
      FROM public.suppliers
     WHERE company_id = v_company AND lower(name) = lower(btrim(v_recv.supplier))
     ORDER BY created_at
     LIMIT 1;
  END IF;

  PERFORM set_config('app.stock_ledger_bypass', 'receiving_finalize', true);

  FOR v_item IN
    SELECT ci.*
      FROM public.wms_conference_items ci
     WHERE ci.conference_id = _conference_id
       AND ci.company_id = v_company
       AND ci.checked_qty > 0
       AND ci.product_id IS NOT NULL
     ORDER BY ci.id
     FOR UPDATE
  LOOP
    v_lot_id := NULL;

    IF NULLIF(btrim(COALESCE(v_item.lot_number, '')), '') IS NOT NULL THEN
      SELECT * INTO v_lot
        FROM public.stock_lots
       WHERE company_id = v_company
         AND lot_number = btrim(v_item.lot_number)
         AND product_code = v_item.product_code
       LIMIT 1
       FOR UPDATE;

      IF FOUND THEN
        IF v_lot.product_id IS NOT NULL AND v_lot.product_id <> v_item.product_id THEN
          RAISE EXCEPTION 'O lote % já pertence a outro produto', v_item.lot_number;
        END IF;

        UPDATE public.stock_lots
           SET product_id = COALESCE(product_id, v_item.product_id),
               quantity = COALESCE(quantity, 0) + v_item.checked_qty,
               initial_quantity = COALESCE(initial_quantity, quantity, 0) + v_item.checked_qty,
               received_qty = COALESCE(received_qty, 0) + v_item.checked_qty,
               remaining_qty = COALESCE(remaining_qty, 0) + v_item.checked_qty,
               supplier = COALESCE(supplier, NULLIF(btrim(COALESCE(v_recv.supplier, '')), '')),
               supplier_id = COALESCE(supplier_id, v_supplier_id),
               status = CASE
                 WHEN status = 'consumed' AND COALESCE(remaining_qty, 0) <= 0 THEN 'available'
                 ELSE status
               END,
               updated_at = now()
         WHERE id = v_lot.id;
        v_lot_id := v_lot.id;
      ELSE
        INSERT INTO public.stock_lots (
          company_id, product_id, product_code, product_name, lot_number,
          quantity, initial_quantity, received_qty, remaining_qty,
          supplier, supplier_id, unit_cost, status, quality_status,
          origin, origin_type, origin_reference, auto_generated
        ) VALUES (
          v_company, v_item.product_id, v_item.product_code, v_item.product_name,
          btrim(v_item.lot_number),
          v_item.checked_qty, v_item.checked_qty, v_item.checked_qty, v_item.checked_qty,
          NULLIF(btrim(COALESCE(v_recv.supplier, '')), ''), v_supplier_id, 0,
          'available', 'pending', 'purchase', 'COMPRA',
          COALESCE(v_recv.order_number, v_conf.reference_number), false
        ) RETURNING id INTO v_lot_id;
      END IF;
    END IF;

    INSERT INTO public.stock_movements (
      document_number, product_id, product_code, product_name,
      type, direction, quantity, unit_cost, total_cost,
      batch, reference, notes, operator, source,
      company_id, branch_id, canal_operacional, lot_id
    ) VALUES (
      COALESCE(v_conf.conference_number, ''),
      v_item.product_id,
      v_item.product_code,
      v_item.product_name,
      'receiving', 'in', v_item.checked_qty, 0, 0,
      v_item.lot_number,
      COALESCE(v_recv.order_number, v_conf.reference_number),
      'Recebimento finalizado via conferência ' || v_conf.conference_number,
      COALESCE(v_conf.operator, ''), 'wms_receiving',
      v_company, v_recv.branch_id, v_recv.canal_operacional, v_lot_id
    );
    v_inserted := v_inserted + 1;
  END LOOP;

  PERFORM set_config('app.stock_ledger_bypass', '', true);

  UPDATE public.wms_conference_records
     SET status = 'completed',
         completed_at = COALESCE(completed_at, now()),
         ledger_finalized_at = now(),
         ledger_items_count = v_inserted,
         updated_at = now()
   WHERE id = _conference_id AND company_id = v_company;

  IF v_recv.id IS NOT NULL THEN
    UPDATE public.wms_receiving_orders
       SET status = 'completed', received_date = now()
     WHERE id = v_recv.id AND company_id = v_company;
  END IF;

  RETURN jsonb_build_object(
    'conference_id', _conference_id,
    'items_ledgered', v_inserted,
    'receiving_order_id', v_recv.id,
    'already_finalized', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_receiving_conference(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_receiving_conference(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.scan_wms_conference_item(uuid, text, uuid) IS
  'Incremento atômico e idempotente por chave; bloqueia conferência/item, exige usuário e empresa do registro.';
COMMENT ON FUNCTION public.create_wms_conference(text, text, text, text, text, jsonb) IS
  'Cria cabeçalho e itens da conferência na mesma transação, sempre sob a empresa do usuário autenticado.';
