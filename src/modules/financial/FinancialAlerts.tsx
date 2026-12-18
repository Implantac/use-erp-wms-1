import { PageContainer } from '@/shared/components/PageContainer';
import { EmptyState } from '@/shared/components/EmptyState';
import { PageHeader } from '@/shared/components/PageHeader';
import { Button } from '@/ui/base/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/ui/base/card';
import { Badge } from '@/ui/base/badge';
import { useFinancialAlerts, useDetectFinancialAlerts, useUpdateAlertStatus } from '@/hooks/financial/useFinancialAlerts';
import { AlertTriangle, AlertCircle, Bell, Check, RefreshCw, type LucideIcon } from 'lucide-react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';

type BadgeVariant = 'default' | 'secondary' | 'destructive' | 'outline';

const SEVERITY: Record<string, { variant: BadgeVariant; icon: LucideIcon }> = {
  info: { variant: 'secondary', icon: Bell },
  warning: { variant: 'default', icon: AlertTriangle },
  critical: { variant: 'destructive', icon: AlertCircle },
};

export default function FinancialAlertsPage() {
  const { data: alerts = [] } = useFinancialAlerts('open');
  const detect = useDetectFinancialAlerts();
  const update = useUpdateAlertStatus();

  const stats = {
    critical: alerts.filter((a) => a.severity === 'critical').length,
    warning: alerts.filter((a) => a.severity === 'warning').length,
    info: alerts.filter((a) => a.severity === 'info').length,
  };

  return (
    <PageContainer>
      <PageHeader
        title="🚨 Alertas Financeiros Inteligentes"
        description="Detecção automática de saldo negativo projetado, queda de receita e aumento de despesas."
        actions={
          <Button onClick={() => detect.mutate()} disabled={detect.isPending}>
            <RefreshCw className={`mr-2 h-4 w-4 ${detect.isPending ? 'animate-spin' : ''}`} />
            Analisar agora
          </Button>
        }
      />

      <div className="grid grid-cols-3 gap-4">
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Críticos</p>
            <p className="text-2xl font-bold text-destructive-text">{stats.critical}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Atenção</p>
            <p className="text-2xl font-bold">{stats.warning}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Informativos</p>
            <p className="text-2xl font-bold text-muted-foreground">{stats.info}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Alertas abertos</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {alerts.length === 0 && (
            <EmptyState
              icon={Bell}
              title="Nenhum alerta aberto"
              description="Alertas financeiros detectam inadimplência, fluxo negativo, concentração de risco e outros eventos críticos."
              action={{ label: 'Analisar agora', onClick: () => detect.mutate(), icon: RefreshCw }}
            />
          )}
          {alerts.map((a) => {
            const sev = SEVERITY[a.severity] || SEVERITY.info;
            const Icon = sev.icon;
            return (
              <div key={a.id} className="flex items-start gap-3 p-4 border rounded-lg bg-card">
                <Icon className={`h-5 w-5 mt-0.5 ${a.severity === 'critical' ? 'text-destructive-text' : 'text-muted-foreground'}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-semibold">{a.title}</p>
                    <Badge variant={sev.variant}>{a.severity}</Badge>
                    <Badge variant="outline" className="text-xs">{a.alert_type}</Badge>
                  </div>
                  {a.description && <p className="text-sm text-muted-foreground mt-1">{a.description}</p>}
                  <p className="text-xs text-muted-foreground mt-2">
                    {format(new Date(a.created_at), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                  </p>
                </div>
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => update.mutate({ id: a.id, status: 'acknowledged' })}
                  >
                    Visto
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => update.mutate({ id: a.id, status: 'resolved' })}
                  >
                    <Check className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </PageContainer>
  );
}
