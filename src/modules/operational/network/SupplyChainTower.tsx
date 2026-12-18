import { PageContainer } from "@/shared/components/PageContainer";
import { PageHeader } from "@/shared/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/ui/base/card";
import { Badge } from "@/ui/base/badge";
import { Button } from "@/ui/base/button";
import { 
  TowerControl, 
  AlertTriangle, 
  TrendingUp, 
  Truck, 
  Brain,
  Clock,
  ArrowRight,
  ChevronRight,
  Filter,
  CheckCircle2
} from "lucide-react";
import { useEstoqueMatrix } from "@/hooks/inventory/useEstoqueMatrix";
import { stockEngine } from "@/services/operational/inventory/stockEngine";
import { Link, useNavigate } from "react-router-dom";
import { useTransferOrders } from "@/hooks/operational/network/useNetworkArchitecture";

export default function SupplyChainTower() {
  const navigate = useNavigate();
  const { data: matrix = [], isLoading: isMatrixLoading } = useEstoqueMatrix('', true);
  const { data: transfers = [] } = useTransferOrders();

  const ruptures = matrix.filter(item => item.quantity <= 0).length;
  const criticalCoverage = matrix.filter(item => {
    const p = stockEngine.calculateProjected(item);
    return p.coverageDays < 3;
  }).length;

  const inTransitCount = transfers.filter((t: any) => 
    ['EXPEDIDA', 'EM TRÂNSITO'].includes(t.current_status)
  ).length;

  const pendingApprovals = transfers.filter((t: any) => 
    t.current_status === 'SUGERIDA'
  ).length;

  const suggestionsCount = matrix.filter(item => {
    const p = stockEngine.calculateProjected(item);
    return p.status === 'critical' || p.status === 'attention';
  }).length;

  return (
    <PageContainer loading={isMatrixLoading}>
      <PageHeader 
        title="Torre de Controle de Abastecimento" 
        description="Gestão preditiva e orquestração de malha logística Read & Grow"
        icon={TowerControl}
      >
        <div className="flex gap-2">
          <Button variant="outline" size="sm" className="gap-2">
            <Filter className="h-4 w-4" /> Filtros
          </Button>
          <Button size="sm" className="gap-2">
            <Brain className="h-4 w-4" /> IA: Otimizar Malha
          </Button>
        </div>
      </PageHeader>

      <div className="grid grid-cols-1 md:grid-cols-5 gap-4 mb-6">
        <StatCard title="Rupturas" value={ruptures} icon={AlertTriangle} variant="destructive" />
        <StatCard title="Críticos" value={criticalCoverage} icon={TrendingUp} variant="warning" />
        <StatCard title="Em Trânsito" value={inTransitCount} icon={Truck} variant="info" />
        <StatCard title="Aprovação" value={pendingApprovals} icon={CheckCircle2} variant="success" />
        <StatCard title="Sugestões" value={suggestionsCount} icon={Brain} variant="default" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg">Prioridades de Abastecimento</CardTitle>
            <CardDescription>SKUs com maior risco de ruptura nos próximos 3 dias</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y">
              {matrix.slice(0, 8).map((item, idx) => {
                const projected = stockEngine.calculateProjected(item);
                return (
                  <div key={idx} className="p-4 flex items-center justify-between hover:bg-muted/50 transition-colors">
                    <div className="flex items-center gap-3">
                      <div className={projected.status === 'critical' ? 'text-destructive-text' : 'text-amber-500'}>
                        <AlertTriangle className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-sm font-bold">{item.product_name}</p>
                        <p className="text-[10px] text-muted-foreground">{item.branch_name} | SKU: {item.product_code}</p>
                      </div>
                    </div>
                    <div className="text-right flex items-center gap-6">
                        <div>
                            <p className="text-[10px] uppercase text-muted-foreground font-medium">Cobertura</p>
                            <p className={`text-sm font-bold ${projected.status === 'critical' ? 'text-destructive-text' : 'text-amber-500'}`}>
                                {projected.coverageDays.toFixed(1)} dias
                            </p>
                        </div>
                        <div>
                            <p className="text-[10px] uppercase text-muted-foreground font-medium">Falta</p>
                            <p className="text-sm font-bold">{item.min_stock - projected.projected} un</p>
                        </div>
                        <Button variant="ghost" size="icon" asChild>
                            <Link to="/logistica/reposicao-inteligente">
                                <ChevronRight className="h-4 w-4" />
                            </Link>
                        </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6">
            <Card className="bg-primary/5 border-primary/20">
                <CardHeader>
                    <CardTitle className="text-md">Saúde da Rede</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="flex justify-between items-center text-sm">
                        <span className="text-muted-foreground">Lojas com Risco</span>
                        <Badge variant="outline" className="text-destructive-text border-destructive/20">{criticalCoverage} Unidades</Badge>
                    </div>
                    <div className="flex justify-between items-center text-sm">
                        <span className="text-muted-foreground">Eficiência de Giro</span>
                        <span className="font-bold text-success-text">92.4%</span>
                    </div>
                    <Button className="w-full gap-2 mt-4" asChild>
                        <Link to="/operacional/saude-lojas">
                            Ver Mapa de Saúde <ArrowRight className="h-4 w-4" />
                        </Link>
                    </Button>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="text-md flex items-center gap-2">
                        <Brain className="h-4 w-4 text-primary-text" /> Sugestões Pendentes
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="space-y-4">
                        <div className="p-3 rounded-lg border bg-accent/30 text-xs">
                            <p className="font-bold">Otimização de Surplus</p>
                            <p className="text-muted-foreground mt-1">Identificamos excesso de estoque em lojas que podem suprir as rupturas críticas identificadas.</p>
                            <Button variant="link" className="p-0 h-auto text-[10px] mt-2 text-primary-text" asChild>
                                <Link to="/logistica/reposicao-inteligente">Analisar agora</Link>
                            </Button>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>
      </div>
    </PageContainer>
  );
}

function StatCard({ title, value, icon: Icon, variant = 'default' }: any) {
    const colors = {
        default: 'bg-muted/50 border-border',
        destructive: 'bg-destructive/5 border-destructive/20 text-destructive-text',
        warning: 'bg-amber-500/5 border-amber-500/20 text-amber-600',
        info: 'bg-blue-500/5 border-blue-500/20 text-blue-600',
        success: 'bg-success/5 border-success/20 text-success-text'
    };
    return (
        <Card className={colors[variant as keyof typeof colors]}>
            <CardContent className="p-4 flex flex-col items-center justify-center gap-1">
                <Icon className="h-4 w-4 opacity-70" />
                <p className="text-[10px] font-bold uppercase tracking-wider opacity-70">{title}</p>
                <p className="text-2xl font-black">{value}</p>
            </CardContent>
        </Card>
    );
}
