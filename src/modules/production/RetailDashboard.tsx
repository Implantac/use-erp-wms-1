import { Card, CardContent, CardHeader, CardTitle } from "@/ui/base/card";
import { ShoppingCart, TrendingUp, Users, Store } from "lucide-react";

export default function RetailDashboard() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-3xl font-bold tracking-tight">Dashboard de Varejo / Redes</h2>
      </div>
      
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Vendas Total (Dia)</CardTitle>
            <TrendingUp className="h-4 w-4 text-success-text" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">R$ 154.200</div>
            <p className="text-xs text-muted-foreground">+12% vs mesmo dia semana passada</p>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Ticket Médio</CardTitle>
            <ShoppingCart className="h-4 w-4 text-primary-text" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">R$ 245,50</div>
            <p className="text-xs text-muted-foreground">Estável nos últimos 30 dias</p>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Fluxo de Clientes</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">1.240</div>
            <p className="text-xs text-muted-foreground">Conversão média: 18%</p>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Lojas Ativas</CardTitle>
            <Store className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">45 / 45</div>
            <p className="text-xs text-muted-foreground">Sem pendências operacionais</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
