import { useState } from 'react';
import { toastError } from '@/lib/toastHelpers';
import { Card, CardContent, CardHeader, CardTitle } from '@/ui/base/card';
import { Button } from '@/ui/base/button';
import { Input } from '@/ui/base/input';
import { Badge } from '@/ui/base/badge';
import { Label } from '@/ui/base/label';
import { Switch } from '@/ui/base/switch';
import { Textarea } from '@/ui/base/textarea';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/ui/base/table';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/ui/base/dialog';
import { ExportButton } from '@/shared/components/ExportButton';
import { Plus, Search, Edit, Trash2, FolderTree, Package, Filter, Loader2 } from 'lucide-react';
import { EmptyState } from '@/shared/components/EmptyState';
import { useCategories, useCreateCategory, useUpdateCategory, useDeleteCategory, type DbCategory } from '@/hooks/inventory/useCategories';
import { PageContainer } from '@/shared/components/PageContainer';
import { PageHeader } from '@/shared/components/PageHeader';
import { PageLoading } from '@/shared/components/PageLoading';
import { KPICard } from '@/shared/components/KPICard';

export default function CategoriesPage() {
  const { data: categories = [], isLoading } = useCategories();
  const createCategory = useCreateCategory();
  const updateCategory = useUpdateCategory();
  const deleteCategory = useDeleteCategory();
  const [search, setSearch] = useState('');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<DbCategory | null>(null);
  const [formData, setFormData] = useState({ name: '', description: '', active: true });

  const filteredCategories = categories.filter(c =>
    search === '' || c.name.toLowerCase().includes(search.toLowerCase())
  );

  const totalProducts = categories.reduce((sum, c) => sum + (c.products_count || 0), 0);
  const activeCategories = categories.filter(c => c.active).length;

  const handleCreate = () => {
    setEditingCategory(null);
    setFormData({ name: '', description: '', active: true });
    setIsFormOpen(true);
  };

  const handleEdit = (category: DbCategory) => {
    setEditingCategory(category);
    setFormData({ name: category.name, description: category.description || '', active: category.active });
    setIsFormOpen(true);
  };

  const handleSave = () => {
    if (!formData.name.trim()) {
      toastError('O nome da categoria é obrigatório');
      return;
    }
    if (editingCategory) {
      updateCategory.mutate({ id: editingCategory.id, name: formData.name, description: formData.description || undefined, active: formData.active }, { onSuccess: () => setIsFormOpen(false) });
    } else {
      createCategory.mutate({ name: formData.name, description: formData.description || undefined, active: formData.active }, { onSuccess: () => setIsFormOpen(false) });
    }
  };

  const handleDeleteConfirm = () => {
    if (editingCategory) {
      if ((editingCategory.products_count || 0) > 0) {
        toastError('A categoria possui produtos vinculados.', undefined, 'Não é possível excluir');
        setIsDeleteOpen(false);
        return;
      }
      deleteCategory.mutate(editingCategory.id, { onSuccess: () => { setIsDeleteOpen(false); setEditingCategory(null); } });
    }
  };

  if (isLoading) return <PageLoading />;

  return (
    <PageContainer>
      <PageHeader title="Categorias" description="Gerencie as categorias de produtos do estoque">
        <ExportButton
          data={categories as unknown as Record<string, unknown>[]}
          columns={[
            { key: 'name', label: 'Nome' },
            { key: 'description', label: 'Descrição' },
            { key: 'products_count', label: 'Qtd Produtos' },
            { key: 'active', label: 'Ativa', format: (v) => v ? 'Sim' : 'Não' },
          ]}
          filename="categorias"
        />
        <Button onClick={handleCreate}>
          <Plus className="mr-2 h-4 w-4" />
          Nova Categoria
        </Button>
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-3">
        <KPICard title="Total de Categorias" value={categories.length} icon={<FolderTree className="h-5 w-5" />} subtitle={`${activeCategories} ativas`} index={0} />
        <KPICard title="Produtos Cadastrados" value={totalProducts} icon={<Package className="h-5 w-5" />} accentColor="success" subtitle="Em todas as categorias" index={1} />
        <KPICard title="Média por Categoria" value={categories.length > 0 ? Math.round(totalProducts / categories.length) : 0} icon={<Filter className="h-5 w-5" />} accentColor="info" subtitle="Produtos por categoria" index={2} />
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input placeholder="Buscar categorias..." value={search} onChange={e => setSearch(e.target.value)} className="pl-10" />
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead className="text-center">Produtos</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredCategories.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5}>
                    <EmptyState compact icon={FolderTree} title="Nenhuma categoria" description="Organize produtos em categorias e subcategorias para relatórios e curva ABC." />
                  </TableCell>
                </TableRow>
              ) : (
                filteredCategories.map(category => (
                  <TableRow key={category.id}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <FolderTree className="h-4 w-4 text-muted-foreground" />
                        {category.name}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{category.description || '-'}</TableCell>
                    <TableCell className="text-center">
                      <Badge variant="outline">{category.products_count || 0}</Badge>
                    </TableCell>
                    <TableCell>
                      <Badge className={category.active ? 'bg-success/10 text-success-text border-success/30' : 'bg-muted text-muted-foreground'}>
                        {category.active ? 'Ativa' : 'Inativa'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" size="icon" onClick={() => handleEdit(category)}>
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => { setEditingCategory(category); setIsDeleteOpen(true); }}>
                          <Trash2 className="h-4 w-4 text-destructive-text" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingCategory ? 'Editar Categoria' : 'Nova Categoria'}</DialogTitle>
            <DialogDescription>
              {editingCategory ? 'Atualize os dados da categoria.' : 'Preencha os dados para criar uma nova categoria.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="name">Nome *</Label>
              <Input id="name" value={formData.name} onChange={e => setFormData(prev => ({ ...prev, name: e.target.value }))} placeholder="Nome da categoria" />
            </div>
            <div>
              <Label htmlFor="description">Descrição</Label>
              <Textarea id="description" value={formData.description} onChange={e => setFormData(prev => ({ ...prev, description: e.target.value }))} placeholder="Descrição opcional" />
            </div>
            <div className="flex items-center gap-3">
              <Switch id="active" checked={formData.active} onCheckedChange={checked => setFormData(prev => ({ ...prev, active: checked }))} />
              <Label htmlFor="active">Categoria ativa</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsFormOpen(false)}>Cancelar</Button>
            <Button onClick={handleSave} disabled={createCategory.isPending || updateCategory.isPending}>
              {(createCategory.isPending || updateCategory.isPending) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editingCategory ? 'Salvar' : 'Criar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Excluir Categoria</DialogTitle>
            <DialogDescription>
              Tem certeza que deseja excluir a categoria "{editingCategory?.name}"?
              {editingCategory && (editingCategory.products_count || 0) > 0 && (
                <span className="block mt-2 text-destructive-text font-medium">
                  Esta categoria possui {editingCategory.products_count} produtos vinculados e não pode ser excluída.
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDeleteOpen(false)}>Cancelar</Button>
            <Button variant="destructive" onClick={handleDeleteConfirm} disabled={deleteCategory.isPending}>
              {deleteCategory.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Excluir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
