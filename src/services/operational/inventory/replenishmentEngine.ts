import { stockEngine, ProjectedStockResult } from './stockEngine';
import { supabase } from '@/integrations/supabase/client';

export type SourceType = 'FACTORY' | 'CD' | 'STORE' | 'PURCHASE';

export interface SourceOption {
  branchId: string;
  branchName: string;
  type: SourceType;
  availableQty: number;
}

export interface ReplenishmentRecommendation {
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  branchId: string;
  branchName: string;
  companyId?: string;
  minStock: number;
  targetStock: number;
  requiredQty: number;
  suggestedQty: number;
  coverageResult: ProjectedStockResult;
  sourceType: SourceType;
  sourceBranchId?: string;
  sourceBranchName?: string;
  sourceOptions: SourceOption[];
  reason: string;
  urgency: 'critical' | 'attention' | 'normal';
}

export interface NetworkReplenishmentAnalysis {
  recommendations: ReplenishmentRecommendation[];
  /** False means we have no branch stock rows and no active policies. */
  hasMonitoringSetup: boolean;
  monitoredProductCount: number;
}

interface QueryResult<T> {
  data: T | null;
  error: { message?: string } | null;
}

interface StockPosition {
  product_id: string;
  quantity: number;
  reserved_qty: number;
  in_transit_qty: number;
  unit?: string | null;
  product_code?: string | null;
  product_name?: string | null;
}

const FACTORY_TIPOS = ['industria', 'FACTORY'];
const CD_TIPOS = ['cd', 'DISTRIBUTION_CENTER'];
const num = (value: unknown) => Number(value ?? 0) || 0;

function roundQuantity(value: number, unit: string, direction: 'up' | 'down'): number {
  const integralUnits = ['UN', 'UND', 'UNIDADE', 'UNIDADES', 'PC', 'PCS'].includes(unit.trim().toUpperCase());
  const scale = integralUnits ? 1 : 10_000;
  const scaled = value * scale;
  // Avoid binary floating-point noise changing exact decimal thresholds.
  const rounded = direction === 'up'
    ? Math.ceil(scaled - 1e-9)
    : Math.floor(scaled + 1e-9);
  return rounded / scale;
}

function classifyBranch(tipo?: string | null): SourceType {
  if (!tipo) return 'STORE';
  if (FACTORY_TIPOS.includes(tipo)) return 'FACTORY';
  if (CD_TIPOS.includes(tipo)) return 'CD';
  return 'STORE';
}

function unwrap<T>(result: QueryResult<T>, source: string): T {
  if (result.error) throw new Error(result.error.message || `Falha ao consultar ${source}`);
  if (result.data === null) throw new Error(`Resposta vazia ao consultar ${source}`);
  return result.data;
}

async function loadDemand(branchId: string): Promise<Record<string, number>> {
  const result = await (supabase as any).rpc('get_branch_daily_demand', {
    p_branch_id: branchId,
    p_days: 30,
  });
  const rows = unwrap(result, 'demanda diária da unidade') as Array<{ product_id: string; daily_demand: unknown }>;
  const map: Record<string, number> = {};
  rows.forEach((row) => { map[row.product_id] = num(row.daily_demand); });
  return map;
}

function aggregatePositions(rows: any[]): Map<string, StockPosition> {
  const positions = new Map<string, StockPosition>();
  for (const row of rows) {
    if (!row.product_id) continue;
    const position = positions.get(row.product_id) ?? {
      product_id: row.product_id,
      quantity: 0,
      reserved_qty: 0,
      in_transit_qty: 0,
      unit: row.unit ?? null,
      product_code: row.product_code ?? null,
      product_name: row.product_name ?? null,
    };
    // stock_balances may have one row per lot/canal. Roll them up to one
    // operational position per SKU before comparing with a branch policy.
    position.quantity += num(row.quantity);
    position.reserved_qty += num(row.reserved_qty);
    position.in_transit_qty += num(row.in_transit_qty);
    positions.set(row.product_id, position);
  }
  return positions;
}

const policyKey = (branchId: string, productId: string) => `${branchId}:${productId}`;

export const replenishmentEngine = {
  /**
   * Analyzes a branch from its stock ledger plus its active assortment policies.
   * Policy SKUs without a stock_balances row are treated as zero stock, rather
   * than silently disappearing from the shortage scan.
   */
  async getNetworkAnalysis(branchId: string): Promise<NetworkReplenishmentAnalysis> {
    if (!branchId) return { recommendations: [], hasMonitoringSetup: false, monitoredProductCount: 0 };

    const branchResult = await (supabase as any)
      .from('branches')
      .select('id, name, tipo, company_id')
      .eq('id', branchId)
      .maybeSingle();
    if (branchResult.error) throw new Error(branchResult.error.message || 'Falha ao consultar unidade');
    const branch = branchResult.data as any;
    if (!branch) return { recommendations: [], hasMonitoringSetup: false, monitoredProductCount: 0 };
    const companyId = branch.company_id;

    const [balancesResult, policiesResult, networkResult, branchesResult, demand] = await Promise.all([
      (supabase as any).from('stock_balances').select('*').eq('branch_id', branchId),
      // Include source-branch policy too: inter-store recommendations must
      // preserve the source store's own minimum/target rather than drain it.
      (supabase as any).from('replenishment_policies').select('*').eq('company_id', companyId).eq('is_active', true),
      (supabase as any)
        .from('stock_balances')
        .select('product_id, branch_id, quantity, reserved_qty, in_transit_qty')
        .eq('company_id', companyId)
        .neq('branch_id', branchId),
      (supabase as any)
        .from('branches')
        .select('id, name, tipo')
        .eq('company_id', companyId)
        .eq('is_active', true),
      loadDemand(branchId),
    ]);

    const balances = unwrap(balancesResult, 'saldos da loja') as any[];
    const policies = unwrap(policiesResult, 'políticas de reposição') as any[];
    const networkRows = unwrap(networkResult, 'saldos da rede') as any[];
    const branches = unwrap(branchesResult, 'unidades da rede') as any[];

    const targetPolicies = policies.filter((policy) => policy.branch_id === branchId);
    const targetPolicyByProduct = new Map<string, any>(targetPolicies.map((policy) => [policy.product_id, policy]));
    const policyByBranchProduct = new Map<string, any>(
      policies.map((policy) => [policyKey(policy.branch_id, policy.product_id), policy]),
    );

    const targetPositions = aggregatePositions(balances);
    // Replenishment policy defines the branch assortment. A product with a
    // min/max policy but no ledger row is still monitored with a zero balance.
    for (const policy of targetPolicies) {
      if (!targetPositions.has(policy.product_id)) {
        targetPositions.set(policy.product_id, {
          product_id: policy.product_id,
          quantity: 0,
          reserved_qty: 0,
          in_transit_qty: 0,
        });
      }
    }

    const productIds = [...targetPositions.keys()];
    const hasMonitoringSetup = productIds.length > 0;
    if (!hasMonitoringSetup) {
      return { recommendations: [], hasMonitoringSetup: false, monitoredProductCount: 0 };
    }

    const productsResult = await (supabase as any)
      .from('products')
      .select('id, name, code, unit, min_stock, max_stock, abc_classification, image_url')
      .in('id', productIds);
    const products = unwrap(productsResult, 'catálogo de produtos') as any[];
    const productById = new Map(products.map((product) => [product.id, product]));
    const branchById = new Map<string, any>(branches.map((item) => [item.id, item]));
    // Roll all lots for each SKU + source branch into one source candidate.
    const networkBySkuAndBranch = new Map<string, StockPosition>();
    for (const row of networkRows) {
      if (!row.product_id || !row.branch_id) continue;
      const key = policyKey(row.branch_id, row.product_id);
      const position = networkBySkuAndBranch.get(key) ?? {
        product_id: row.product_id,
        quantity: 0,
        reserved_qty: 0,
        in_transit_qty: 0,
      };
      position.quantity += num(row.quantity);
      position.reserved_qty += num(row.reserved_qty);
      position.in_transit_qty += num(row.in_transit_qty);
      networkBySkuAndBranch.set(key, position);
    }
    const recommendations: ReplenishmentRecommendation[] = [];
    for (const [productId, row] of targetPositions) {
      const product = productById.get(productId) || {};
      const unit = row.unit || product.unit || 'UN';
      const policy = targetPolicyByProduct.get(productId);
      const dailyDemand = demand[productId] || 0;
      const minStock = num(policy?.min_stock ?? product.min_stock);
      const coverageTarget = num(policy?.target_coverage_days);
      const coverageStock = coverageTarget > 0 && dailyDemand > 0 ? Math.ceil(coverageTarget * dailyDemand) : 0;
      const policyMax = num(policy?.max_stock);
      const productMax = num(product.max_stock);
      const targetStock = policyMax || coverageStock || productMax || Math.max(minStock * 3, 0);

      // An active policy can intentionally have no min/max yet. Do not invent
      // an order quantity until a target is configured or demand is available.
      if (targetStock <= 0 && minStock <= 0 && dailyDemand <= 0) continue;

      const analysis = stockEngine.calculateProjected(row, {
        dailyDemand,
        minStock,
        maxStock: targetStock || undefined,
      });
      if (analysis.status !== 'critical' && analysis.status !== 'attention') continue;

      const requiredQty = roundQuantity(Math.max(0, (targetStock || minStock) - analysis.projected), unit, 'up');
      if (requiredQty <= 0) continue;

      const sourceOptions: SourceOption[] = [...networkBySkuAndBranch.entries()]
        .filter(([key, position]) => position.product_id === productId && !key.startsWith(`${branchId}:`))
        .map(([key, position]) => {
          const [sourceBranchId] = key.split(':');
          const sourceBranch = branchById.get(sourceBranchId);
          if (!sourceBranch) return null;
          const type = classifyBranch(sourceBranch.tipo);
          const available = Math.max(0, position.quantity - position.reserved_qty);
          const sourcePolicy = policyByBranchProduct.get(policyKey(sourceBranchId, productId));
          const sourceKeepStock = num(sourcePolicy?.max_stock) || num(sourcePolicy?.min_stock);
          // Retain at least the source branch's own policy; absent a policy,
          // conservatively keep half of its available units in that store.
          const cedible = type === 'STORE'
            ? Math.max(0, available - (sourceKeepStock > 0 ? sourceKeepStock : available * 0.5))
            : available;
          return {
            branchId: sourceBranchId,
            branchName: sourceBranch.name || 'Unidade',
            type,
            availableQty: roundQuantity(cedible, unit, 'down'),
          };
        })
        .filter((option): option is SourceOption => Boolean(option && option.availableQty > 0))
        .sort((a, b) => {
          const rank: Record<SourceType, number> = { FACTORY: 0, CD: 1, STORE: 2, PURCHASE: 3 };
          if (rank[a.type] !== rank[b.type]) return rank[a.type] - rank[b.type];
          return b.availableQty - a.availableQty;
        });

      const best = sourceOptions.find((option) => option.availableQty >= requiredQty) || sourceOptions[0] || null;
      const urgency: 'critical' | 'attention' = analysis.status === 'critical' ? 'critical' : 'attention';
      const coverageText = analysis.dailyDemand > 0
        ? `Cobertura de ${analysis.coverageDays.toFixed(1)} dia(s)`
        : 'Sem histórico de saída recente';

      let reason: string;
      if (!best) reason = `${coverageText}. Sem disponibilidade na rede — necessário pedido de compra/produção.`;
      else if (best.type === 'FACTORY') reason = `${coverageText}. Pedido à fábrica ${best.branchName} (${best.availableQty} ${unit} disponíveis).`;
      else if (best.type === 'CD') reason = `${coverageText}. Reposição pelo CD ${best.branchName}.`;
      else reason = `${coverageText}. Remanejamento da ${best.branchName}, que está com sobra de ${best.availableQty} ${unit}.`;

      recommendations.push({
        productId,
        productCode: product.code || row.product_code || '',
        productName: product.name || row.product_name || 'Produto',
        unit,
        branchId,
        branchName: branch.name,
        companyId,
        minStock,
        targetStock: targetStock || minStock,
        requiredQty,
        suggestedQty: best ? Math.min(requiredQty, best.availableQty) : requiredQty,
        coverageResult: analysis,
        sourceType: best ? best.type : 'PURCHASE',
        sourceBranchId: best?.branchId,
        sourceBranchName: best?.branchName,
        sourceOptions,
        reason,
        urgency,
      });
    }

    return {
      recommendations: recommendations.sort((a, b) => {
        if (a.urgency !== b.urgency) return a.urgency === 'critical' ? -1 : 1;
        return a.coverageResult.coverageDays - b.coverageResult.coverageDays;
      }),
      hasMonitoringSetup,
      monitoredProductCount: productIds.length,
    };
  },

  async getNetworkRecommendations(branchId: string): Promise<ReplenishmentRecommendation[]> {
    return (await this.getNetworkAnalysis(branchId)).recommendations;
  },

  async getPrescriptiveRecommendation(productId: string, branchId: string): Promise<ReplenishmentRecommendation | null> {
    const all = await this.getNetworkRecommendations(branchId);
    return all.find((recommendation) => recommendation.productId === productId) || null;
  },
};
