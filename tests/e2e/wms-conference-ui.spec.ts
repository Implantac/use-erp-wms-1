import { test, expect, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Jornada real de navegador para a conferência WMS. Usa apenas credenciais
 * de gerente do ambiente isolado/configurado pelo job authenticated; cria
 * registros únicos e não usa ou apaga dados existentes.
 */
declare const process: { env: Record<string, string | undefined>; cwd(): string };

function generatedEnv(name: string): string | undefined {
  const file = resolve(process.cwd(), '.env.e2e.generated');
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, 'utf8').split(/\r?\n/).find((entry) => entry.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim() || undefined;
}

const appUrl = process.env.E2E_BASE_URL || 'http://127.0.0.1:8080';

async function loginAsManager(page: Page) {
  const email = process.env.E2E_MANAGER_EMAIL || generatedEnv('E2E_MANAGER_EMAIL');
  const password = process.env.E2E_MANAGER_PASSWORD || generatedEnv('E2E_MANAGER_PASSWORD');
  if (!email || !password) throw new Error('E2E_MANAGER_EMAIL/PASSWORD são obrigatórios para a jornada WMS.');
  await page.goto(`${appUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('input[type="email"]').first().waitFor({ state: 'visible', timeout: 60_000 });
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: /entrar|login|acessar/i }).first().click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
}

test.describe('WMS — conferência por interface', () => {
  test('cria, inicia, conta por leitura e conclui uma conferência', async ({ page }) => {
    test.setTimeout(180_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const reference = `E2E-WMS-${Date.now()}`;
    const productCode = `E2E-SKU-${Date.now()}`;

    await loginAsManager(page);
    await page.goto(`${appUrl}/wms/conferencia`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Conferência', exact: true })).toBeVisible({ timeout: 60_000 });

    await page.getByRole('button', { name: 'Nova Conferência' }).click();
    const createDialog = page.getByRole('dialog');
    await createDialog.getByPlaceholder('Nº pedido/recebimento').fill(reference);
    await createDialog.getByPlaceholder('Código').fill(productCode);
    await createDialog.getByPlaceholder('Nome').fill('Produto de teste de leitura WMS');
    await createDialog.getByPlaceholder('Qtd esperada').fill('2');
    await createDialog.getByRole('button', { name: 'Criar Conferência' }).click();
    await expect(createDialog).toBeHidden();

    const row = page.getByRole('row').filter({ hasText: reference });
    await expect(row).toBeVisible();
    await row.getByRole('button').first().click();
    await page.getByRole('menuitem', { name: /Iniciar/ }).click();
    await expect(row).toContainText('Em Andamento');
    // Move away: Sonner pauses its dismissal timer while hovered and overlaps
    // the row's action button near the viewport edge.
    await page.mouse.move(24, 24);
    await expect(page.getByText('Conferência iniciada!')).toBeHidden({ timeout: 15_000 });

    await row.getByRole('button').first().click();
    await page.getByRole('menuitem', { name: /Ver Itens/ }).click();
    const detailDialog = page.getByRole('dialog');
    await expect(detailDialog.getByText(productCode)).toBeVisible();
    const scanner = detailDialog.getByPlaceholder('Escaneie o código do produto...');
    await scanner.fill(productCode);
    await scanner.press('Enter');
    await expect(detailDialog.getByText('(1/2)')).toBeVisible();
    await expect(scanner).toBeEnabled();
    await scanner.fill(productCode);
    await scanner.press('Enter');
    await expect(detailDialog.getByText('1/1 itens')).toBeVisible();
    const itemRow = detailDialog.getByRole('row').filter({ hasText: productCode });
    await expect(itemRow).toContainText('2');
    await page.keyboard.press('Escape');
    await expect(detailDialog).toBeHidden();

    await row.getByRole('button').first().click();
    await page.getByRole('menuitem', { name: /Concluir/ }).click();
    await expect(row).toContainText('Concluída');
    expect(pageErrors, 'a jornada não deve gerar erros de runtime no browser').toEqual([]);
  });
});
