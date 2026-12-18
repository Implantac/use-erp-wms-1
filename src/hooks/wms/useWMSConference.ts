import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

export interface ConferenceRecord {
  id: string;
  conferenceNumber: string;
  referenceType: string;
  referenceId?: string;
  referenceNumber?: string;
  conferenceType: string;
  status: string;
  operator?: string;
  startedAt?: string;
  completedAt?: string;
  totalItems: number;
  checkedItems: number;
  divergences: number;
  approvedBy?: string;
  notes?: string;
  createdAt: string;
}

export interface ConferenceItem {
  id: string;
  conferenceId: string;
  productCode: string;
  productName: string;
  expectedQty: number;
  checkedQty: number;
  divergence: number;
  barcode?: string;
  lotNumber?: string;
  status: string;
  checkedAt?: string;
  notes?: string;
}

export function useWMSConference() {
  const [records, setRecords] = useState<ConferenceRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchRecords = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('wms_conference_records')
      .select('*')
      .order('created_at', { ascending: false });
    
    if (error) { console.error(error); toast.error('Erro ao carregar conferências'); }
    else setRecords((data || []).map((r) => ({
      id: r.id,
      conferenceNumber: r.conference_number,
      referenceType: r.reference_type,
      referenceId: r.reference_id,
      referenceNumber: r.reference_number,
      conferenceType: r.conference_type,
      status: r.status,
      operator: r.operator,
      startedAt: r.started_at,
      completedAt: r.completed_at,
      totalItems: r.total_items,
      checkedItems: r.checked_items,
      divergences: r.divergences,
      approvedBy: r.approved_by,
      notes: r.notes,
      createdAt: r.created_at,
    })));
    setLoading(false);
  }, []);

  const fetchItems = async (conferenceId: string): Promise<ConferenceItem[]> => {
    const { data, error } = await supabase
      .from('wms_conference_items')
      .select('*')
      .eq('conference_id', conferenceId);
    
    if (error) { console.error(error); return []; }
    return (data || []).map((r) => ({
      id: r.id,
      conferenceId: r.conference_id,
      productCode: r.product_code,
      productName: r.product_name,
      expectedQty: Number(r.expected_qty),
      checkedQty: Number(r.checked_qty),
      divergence: Number(r.divergence),
      barcode: r.barcode,
      lotNumber: r.lot_number,
      status: r.status,
      checkedAt: r.checked_at,
      notes: r.notes,
    }));
  };

  const createConference = async (data: {
    reference_type: string;
    reference_number?: string;
    conference_type: string;
    operator?: string;
    items: { product_code: string; product_name: string; expected_qty: number; barcode?: string }[];
  }) => {
    const confNumber = 'CONF-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();
    const { error } = await supabase.rpc('create_wms_conference', {
      _conference_number: confNumber,
      _reference_type: data.reference_type,
      _reference_number: data.reference_number ?? null,
      _conference_type: data.conference_type,
      _operator: data.operator ?? null,
      _items: data.items,
    });

    if (error) { toast.error(error.message || 'Erro ao criar conferência'); return false; }

    toast.success('Conferência criada!');
    await fetchRecords();
    return true;
  };

  const checkItem = async (itemId: string, checkedQty: number) => {
    if (!Number.isFinite(checkedQty) || checkedQty < 0) {
      toast.error('Informe uma quantidade conferida válida (zero ou maior)');
      return false;
    }
    const { error } = await supabase.rpc('set_wms_conference_item_quantity', {
      _item_id: itemId,
      _checked_qty: checkedQty,
    });
    if (error) { toast.error(error.message || 'Erro ao conferir item'); return false; }
    return true;
  };

  /** A leitura é serializada e idempotente no banco, sem read/modify/write no cliente. */
  const scanBarcode = async (conferenceId: string, barcode: string): Promise<{
    success: boolean;
    message: string;
    item?: ConferenceItem;
  }> => {
    const { data, error } = await supabase.rpc('scan_wms_conference_item', {
      _conference_id: conferenceId,
      _barcode: barcode.trim(),
      _scan_key: crypto.randomUUID(),
    });

    if (error || !data) {
      return { success: false, message: error?.message || 'Erro ao registrar leitura' };
    }

    const result = data as {
      success: boolean;
      item?: {
        id: string;
        product_code: string;
        product_name: string;
        expected_qty: number;
        checked_qty: number;
        divergence: number;
        barcode?: string | null;
        status: string;
      };
    };
    if (!result.success || !result.item) {
      return { success: false, message: 'Resposta inválida ao registrar leitura' };
    }

    const item: ConferenceItem = {
      id: result.item.id,
      conferenceId,
      productCode: result.item.product_code,
      productName: result.item.product_name,
      expectedQty: Number(result.item.expected_qty),
      checkedQty: Number(result.item.checked_qty),
      divergence: Number(result.item.divergence),
      barcode: result.item.barcode ?? undefined,
      status: result.item.status,
    };
    return {
      success: true,
      message: `${item.productName} (${item.checkedQty}/${item.expectedQty})`,
      item,
    };
  };

  const startConference = async (id: string, operator: string) => {
    const { error } = await supabase.from('wms_conference_records').update({
      status: 'in_progress', operator, started_at: new Date().toISOString(),
    }).eq('id', id);
    if (error) { toast.error('Erro ao iniciar'); return; }
    toast.success('Conferência iniciada!');
    await fetchRecords();
  };

  const completeConference = async (id: string) => {
    const { data, error } = await supabase.rpc('complete_wms_conference', { _conference_id: id });
    if (error) { toast.error(error.message || 'Erro ao concluir'); return false; }
    const result = data as { status?: string; divergences?: number } | null;
    const divergences = Number(result?.divergences ?? 0);
    toast.success(divergences > 0 ? `Conferência com ${divergences} divergência(s)` : 'Conferência concluída sem divergências!');
    await fetchRecords();
    return true;
  };

  /**
   * Finaliza uma conferência de RECEBIMENTO gerando movimentações no ledger imutável.
   * Requer que todos os itens conferidos (checked_qty > 0) tenham product_id vinculado.
   */
  const finalizeReceivingToLedger = async (id: string): Promise<boolean> => {
    const { data, error } = await supabase.rpc('finalize_receiving_conference', { _conference_id: id });
    if (error) {
      toast.error(error.message || 'Erro ao finalizar recebimento');
      return false;
    }
    const result = data as { items_ledgered?: number; already_finalized?: boolean } | null;
    if (result?.already_finalized) {
      toast.success(`Este recebimento já havia sido lançado no ledger (${result.items_ledgered ?? 0} item(ns)).`);
    } else {
      toast.success(`Recebimento finalizado: ${result?.items_ledgered ?? 0} item(ns) lançado(s) no ledger`);
    }
    await fetchRecords();
    return true;
  };

  useEffect(() => { fetchRecords(); }, [fetchRecords]);
  return { records, loading, refetch: fetchRecords, fetchItems, createConference, checkItem, scanBarcode, startConference, completeConference, finalizeReceivingToLedger };
}
