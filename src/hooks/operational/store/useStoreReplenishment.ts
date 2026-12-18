import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEnterprise } from '@/core/auth/EnterpriseContext';
import { replenishmentEngine, ReplenishmentRecommendation } from '@/services/operational/inventory/replenishmentEngine';
import { toastSuccess, toastError } from '@/lib/toastHelpers';

export interface ReplenishmentRequestInput {
  recommendation: ReplenishmentRecommendation;
  quantity: number;
  notes?: string;
}

export function useStoreReplenishment() {
  const { currentBranch } = useEnterprise();
  const branchId = currentBranch?.id;
  const queryClient = useQueryClient();

  const recommendationsQuery = useQuery({
    queryKey: ['store-replenishment', branchId],
    queryFn: () => replenishmentEngine.getNetworkAnalysis(branchId!),
    enabled: !!branchId,
    staleTime: 1000 * 60 * 2,
  });

  const createRequest = useMutation({
    mutationFn: async ({ recommendation, quantity }: ReplenishmentRequestInput) => {
      if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Informe uma quantidade válida.');
      // The store requests supply without selecting a source. The warehouse
      // decides whether it comes from another store, the DC, or the factory.
      const { createSupplyRequest } = await import('@/services/operational/store/supplyService');
      return createSupplyRequest(recommendation.branchId, recommendation.productId, quantity);
    },
    onSuccess: () => {
      toastSuccess('Abastecimento solicitado', 'O almoxarifado vai analisar a melhor origem: outra Loja, CD ou fábrica.');
      queryClient.invalidateQueries({ queryKey: ['store-replenishment'] });
      queryClient.invalidateQueries({ queryKey: ['supply-requests'] });
      queryClient.invalidateQueries({ queryKey: ['supply-chain-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['stock-in-transit'] });
      queryClient.invalidateQueries({ queryKey: ['store-kpis'] });
    },
    onError: (error) => toastError(error, 'Não foi possível solicitar o abastecimento.'),
  });

  const analysis = recommendationsQuery.data;
  return {
    recommendations: analysis?.recommendations || [],
    hasMonitoringSetup: analysis?.hasMonitoringSetup ?? false,
    monitoredProductCount: analysis?.monitoredProductCount ?? 0,
    isLoading: recommendationsQuery.isLoading,
    isError: recommendationsQuery.isError,
    error: recommendationsQuery.error,
    refetch: recommendationsQuery.refetch,
    createRequest: createRequest.mutateAsync,
    isSubmitting: createRequest.isPending,
  };
}
