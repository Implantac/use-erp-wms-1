import { useState } from 'react';
import { Plus, Building2, Wallet, TrendingUp } from 'lucide-react';
import { PageContainer } from '@/shared/components/PageContainer';
import { PageHeader } from '@/shared/components/PageHeader';
import { PageLoading } from '@/shared/components/PageLoading';
import { KPICard } from '@/shared/components/KPICard';
import { Button } from '@/ui/base/button';
import { Input } from '@/ui/base/input';
import { Label } from '@/ui/base/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/ui/base/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from '@/ui/base/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/ui/base/select';
import { Badge } from '@/ui/base/badge';
import { useBankAccounts, useCreateBankAccount } from '@/hooks/financial/useBankAccounts';
import { TransferDialog } from '@/components/financial/TransferDialog';

import { formatBRL } from '@/lib/formatters';
import { EmptyState } from '@/shared/components/EmptyState';
export default function BankAccounts() {
  const { data: accounts = [], isLoading } = useBankAccounts();
  const createMut = useCreateBankAccount();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', bank_name: '', bank_code: '', agency: '', account_number: '', account_type: 'checking' });

  const handleSubmit = () => {
    if (!form.name || !form.bank_name) return;
    createMut.mutate(form, { onSuccess: () => { setOpen(false); setForm({ name: '', bank_name: '', bank_code: '', agency: '', account_number: '', account_type: 'checking' }); } });
  };

  const totalBalance = accounts.reduce((s, a) => s + Number(a.balance), 0);

  if (isLoading) return <PageLoading message="Carregando contas bancárias..." />;

  return (
    <PageContainer>
      <PageHeader title="Tesouraria" description="Controle de contas bancárias e saldos">
        <TransferDialog />
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild><Button className="gap-2"><Plus className="h-4 w-4" />Nova Conta</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Nova Conta Bancária</DialogTitle></DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2"><Label>Nome *</Label><Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Conta Principal" /></div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2"><Label>Banco *</Label><Input value={form.bank_name} onChange={e => setForm({ ...form, bank_name: e.target.value })} placeholder="Banco do Brasil" /></div>
                <div className="grid gap-2"><Label>Código</Label><Input value={form.bank_code} onChange={e => setForm({ ...form, bank_code: e.target.value })} placeholder="001" /></div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2"><Label>Agência</Label><Input value={form.agency} onChange={e => setForm({ ...form, agency: e.target.value })} /></div>
                <div className="grid gap-2"><Label>Conta</Label><Input value={form.account_number} onChange={e => setForm({ ...form, account_number: e.target.value })} /></div>
              </div>
              <div className="grid gap-2">
                <Label>Tipo</Label>
                <Select value={form.account_type} onValueChange={v => setForm({ ...form, account_type: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="checking">Conta Corrente</SelectItem>
                    <SelectItem value="savings">Poupança</SelectItem>
                    <SelectItem value="investment">Investimento</SelectItem>
                    <SelectItem value="cash">Caixa</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
              <Button onClick={handleSubmit} disabled={createMut.isPending}>Salvar</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-3">
        <KPICard index={0} title="Saldo Total" value={formatBRL(totalBalance)} icon={<Wallet className="h-5 w-5" />} accentColor="primary" />
        <KPICard index={1} title="Contas Ativas" value={accounts.filter(a => a.active).length.toString()} icon={<Building2 className="h-5 w-5" />} accentColor="success" />
        <KPICard index={2} title="Maior Saldo" value={formatBRL(accounts.length > 0 ? Math.max(...accounts.map(a => Number(a.balance))) : 0)} icon={<TrendingUp className="h-5 w-5" />} accentColor="info" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {accounts.map(acc => (
          <Card key={acc.id}>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <div className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-primary-text" />
                <div>
                  <CardTitle className="text-sm">{acc.name}</CardTitle>
                  <p className="text-xs text-muted-foreground">{acc.bank_name} {acc.agency && `| Ag: ${acc.agency}`} {acc.account_number && `| CC: ${acc.account_number}`}</p>
                </div>
              </div>
              <Badge variant={acc.active ? 'default' : 'secondary'}>{acc.active ? 'Ativa' : 'Inativa'}</Badge>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold">{formatBRL(Number(acc.balance))}</p>
              <p className="text-xs text-muted-foreground mt-1">{acc.account_type === 'checking' ? 'Conta Corrente' : acc.account_type === 'savings' ? 'Poupança' : acc.account_type === 'investment' ? 'Investimento' : 'Caixa'}</p>
            </CardContent>
          </Card>
        ))}
        {accounts.length === 0 && (
          <div className="col-span-full">
            <EmptyState
              icon={Building2}
              title="Nenhuma conta bancária cadastrada"
              description="Cadastre suas contas bancárias para acompanhar saldos, conciliar extratos e emitir boletos."
            />
          </div>
        )}
      </div>
    </PageContainer>
  );
}
