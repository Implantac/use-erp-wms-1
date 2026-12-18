import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  responses: {} as Record<string, unknown[]>,
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: mocks.from, rpc: mocks.rpc },
}));

import { replenishmentEngine } from './replenishmentEngine';

const COMPANY = 'company-a';
const TARGET = 'store-target';
const SOURCE = 'store-source';
const FACTORY = 'factory';
const SKU = 'sku-fabric';

function query(data: unknown) {
  const result = { data, error: null };
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    neq: () => builder,
    in: () => builder,
    maybeSingle: async () => result,
    then: (resolve: (value: typeof result) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return builder;
}

function setup({
  targetBalances = [],
  networkBalances = [],
  policies = [],
  branches = [{ id: TARGET, name: 'Loja Centro', tipo: 'filial' }],
}: {
  targetBalances?: unknown[];
  networkBalances?: unknown[];
  policies?: unknown[];
  branches?: unknown[];
} = {}) {
  mocks.responses = {
    branches: [
      { id: TARGET, name: 'Loja Centro', tipo: 'filial', company_id: COMPANY },
      branches,
    ],
    stock_balances: [targetBalances, networkBalances],
    replenishment_policies: [policies],
    products: [[{ id: SKU, code: 'PLUMA-01', name: 'Algodão em pluma', unit: 'kg', min_stock: 0, max_stock: 0 }]],
  };
  mocks.from.mockImplementation((table: string) => query((mocks.responses[table] || []).shift() ?? []));
  mocks.rpc.mockResolvedValue({ data: [], error: null });
}

const policy = (branchId: string, overrides: Record<string, unknown> = {}) => ({
  branch_id: branchId,
  product_id: SKU,
  is_active: true,
  min_stock: 10,
  max_stock: 20,
  target_coverage_days: 7,
  ...overrides,
});

describe('replenishmentEngine — SKU sem linha de saldo e rede multi-loja', () => {
  beforeEach(() => {
    mocks.from.mockReset();
    mocks.rpc.mockReset();
  });

  it('gera ruptura em saldo zero quando há política e agrega lotes da outra loja', async () => {
    setup({
      policies: [policy(TARGET), policy(SOURCE, { min_stock: 5, max_stock: 10 })],
      branches: [
        { id: TARGET, name: 'Loja Centro', tipo: 'filial' },
        { id: SOURCE, name: 'Loja Norte', tipo: 'filial' },
        { id: FACTORY, name: 'Fábrica', tipo: 'industria' },
      ],
      // O destino não tem nenhuma linha stock_balances para PLUMA-01.
      targetBalances: [],
      // A Loja Norte tem duas linhas/lotes; devem virar uma origem disponível.
      networkBalances: [
        { product_id: SKU, branch_id: SOURCE, quantity: 30, reserved_qty: 5, in_transit_qty: 0 },
        { product_id: SKU, branch_id: SOURCE, quantity: 20, reserved_qty: 0, in_transit_qty: 0 },
        { product_id: SKU, branch_id: FACTORY, quantity: 100, reserved_qty: 0, in_transit_qty: 0 },
      ],
    });

    const result = await replenishmentEngine.getNetworkAnalysis(TARGET);
    expect(result.hasMonitoringSetup).toBe(true);
    expect(result.monitoredProductCount).toBe(1);
    expect(result.recommendations).toHaveLength(1);
    expect(result.recommendations[0]).toMatchObject({
      productCode: 'PLUMA-01',
      productName: 'Algodão em pluma',
      targetStock: 20,
      requiredQty: 20,
      urgency: 'critical',
      coverageResult: { physical: 0, projected: 0, status: 'critical' },
    });
    expect(result.recommendations[0].sourceOptions).toContainEqual({
      branchId: SOURCE,
      branchName: 'Loja Norte',
      type: 'STORE',
      availableQty: 35,
    });
  });

  it('preserva quantidades fracionárias em kg sem arredondar para unidades inteiras', async () => {
    setup({
      policies: [
        policy(TARGET, { min_stock: 10.25, max_stock: 20.25 }),
        policy(SOURCE, { min_stock: 5, max_stock: 10.125 }),
      ],
      branches: [
        { id: TARGET, name: 'Loja Centro', tipo: 'filial' },
        { id: SOURCE, name: 'Loja Norte', tipo: 'filial' },
      ],
      targetBalances: [],
      networkBalances: [
        { product_id: SKU, branch_id: SOURCE, quantity: 32.875, reserved_qty: 0, in_transit_qty: 0 },
      ],
    });

    const result = await replenishmentEngine.getNetworkAnalysis(TARGET);
    expect(result.recommendations[0]).toMatchObject({
      unit: 'kg',
      requiredQty: 20.25,
      suggestedQty: 20.25,
    });
    expect(result.recommendations[0].sourceOptions).toContainEqual({
      branchId: SOURCE,
      branchName: 'Loja Norte',
      type: 'STORE',
      availableQty: 22.75,
    });
  });

  it('soma lotes da própria loja antes de decidir ruptura e cria uma única sugestão por SKU', async () => {
    setup({
      policies: [policy(TARGET)],
      targetBalances: [
        { product_id: SKU, quantity: 5, reserved_qty: 1, in_transit_qty: 0, unit: 'kg' },
        { product_id: SKU, quantity: 4, reserved_qty: 0, in_transit_qty: 0, unit: 'kg' },
      ],
      networkBalances: [],
    });

    const result = await replenishmentEngine.getNetworkAnalysis(TARGET);
    expect(result.recommendations).toHaveLength(1);
    expect(result.recommendations[0].coverageResult).toMatchObject({
      physical: 9,
      reserved: 1,
      available: 8,
      projected: 8,
      status: 'attention',
    });
    expect(result.recommendations[0].requiredQty).toBe(12);
  });

  it('distingue ausência de cobertura configurada de estoque equilibrado', async () => {
    setup({ targetBalances: [], policies: [], networkBalances: [] });
    const result = await replenishmentEngine.getNetworkAnalysis(TARGET);
    expect(result).toEqual({ recommendations: [], hasMonitoringSetup: false, monitoredProductCount: 0 });
    expect(mocks.from).not.toHaveBeenCalledWith('products');
  });

  it('falha fechado quando a consulta de saldos falha', async () => {
    setup();
    mocks.from.mockImplementation((table: string) => {
      if (table === 'branches') return query({ id: TARGET, name: 'Loja Centro', tipo: 'filial', company_id: COMPANY });
      if (table === 'stock_balances') {
        const builder = query([]);
        builder.then = (resolve: (value: any) => unknown) => Promise.resolve({ data: null, error: { message: 'RLS denied' } }).then(resolve);
        return builder;
      }
      return query([]);
    });

    await expect(replenishmentEngine.getNetworkAnalysis(TARGET)).rejects.toThrow('RLS denied');
  });
});
