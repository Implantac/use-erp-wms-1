import { test, expect, type Page } from '@playwright/test';
import { generated, loginAs, required } from './isolated-helpers';

const APP = 'http://127.0.0.1:8080';
const TEXTILE_STORE_EMAIL = 'loja-qa03@useerp.test';
const TEXTILE_STORE_PASSWORD = 'Qa03Loja@2026';
const MANAGER_EMAIL = 'etcsuporte889@gmail.com';
const MANAGER_PASSWORD = 'SenhaTeste123';
const blockedProductionRequests: string[] = [];

async function loginInBrowser(page: Page, email: string, password: string) {
  const env = generated();
  // public/config.js normally points at the deployed project. Replace it with
  // the disposable backend for this browser context and fail closed if any
  // Supabase production URL is ever requested by the isolated E2E.
  await page.route('**/config.js', (route) => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: `window.__USE_ERP_CONFIG__ = { SUPABASE_URL: ${JSON.stringify(env.VITE_SUPABASE_URL)}, SUPABASE_PUBLISHABLE_KEY: ${JSON.stringify(env.VITE_SUPABASE_PUBLISHABLE_KEY)} };`,
  }));
  await page.route(/^https:\/\/[^/]+\.supabase\.co(?:\/|$)/, async (route) => {
    blockedProductionRequests.push(route.request().url());
    await route.abort();
  });
  await page.goto(`${APP}/login`);
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: /entrar|login|acessar/i }).first().click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
}

test.describe('QA-02 UI — reposição têxtil multi-loja', () => {
  test('SKU sem linha de saldo aparece como ruptura; Loja pede e gestor remaneja de outra Loja', async ({ page, browser }) => {
    const env = generated();
    const requesterBranch = required('E2E_STORE_BRANCH_ID', env.E2E_STORE_BRANCH_ID);
    const secondStoreBranch = required('E2E_SECOND_STORE_BRANCH_ID', env.E2E_SECOND_STORE_BRANCH_ID);
    const productId = required('E2E_UI_PRODUCT_ID', env.E2E_UI_PRODUCT_ID);
    const renderWarnings: string[] = [];
    const watchRenderWarnings = (target: Page) => {
      target.on('console', (message) => {
        if ((message.type() === 'error' || message.type() === 'warning')
          && /Cannot update a component .* while rendering a different component|validateDOMNesting\(/i.test(message.text())) {
          renderWarnings.push(message.text());
        }
      });
      target.on('pageerror', (error) => console.error(`[browser pageerror] ${error.stack ?? error.message}`));
    };
    watchRenderWarnings(page);

    const storeClient = await loginAs('store');
    const zeroBalance = await storeClient.from('stock_balances')
      .select('product_id').eq('branch_id', requesterBranch).eq('product_id', productId);
    expect(zeroBalance.error, zeroBalance.error?.message).toBeNull();
    expect(zeroBalance.data, 'o fixture precisa representar SKU sem linha de saldo na Loja').toHaveLength(0);

    await loginInBrowser(page, TEXTILE_STORE_EMAIL, TEXTILE_STORE_PASSWORD);
    // The app shell can render before the tenant/operational scope hydrates.
    // Wait for the selected QA branch before entering a scope-gated route.
    await expect(page.getByRole('button', { name: /Unidade ativa.*Loja QA-02/ })).toBeVisible({ timeout: 60_000 });
    await page.goto(`${APP}/operacional/loja/central`);
    await expect(page.getByRole('heading', { name: 'MINHA LOJA' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Reposição da Loja')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Algodão em pluma').first()).toBeVisible();
    await expect(page.getByText('Ruptura').first()).toBeVisible();
    await expect(page.getByText(/Loja QA-03 \(40 kg\)/)).toBeVisible();
    await expect(page.getByText('Estoque equilibrado')).toHaveCount(0);

    await page.getByRole('tab', { name: 'Solicitar', exact: true }).click();
    await page.locator('#supply-request-product').click();
    await page.getByRole('option', { name: /PLUMA-UI-QA/ }).click();
    await page.locator('#supply-request-quantity').fill('7');
    await page.locator('#supply-request-quantity')
      .locator('xpath=../../..')
      .getByRole('button', { name: 'Solicitar abastecimento', exact: true }).click();
    await expect(page.getByText(/Solicitação enviada/)).toBeVisible({ timeout: 20_000 });

    const managerClient = await loginAs('manager');
    const newRequest = await managerClient.from('supply_requests')
      .select('id, status, quantity, requester_branch_id, product_id')
      .eq('requester_branch_id', requesterBranch)
      .eq('product_id', productId)
      .eq('status', 'PENDENTE')
      .order('created_at', { ascending: false })
      .limit(1);
    expect(newRequest.error, newRequest.error?.message).toBeNull();
    expect(String(newRequest.data?.[0]?.status)).toBe('PENDENTE');
    expect(Number(newRequest.data?.[0]?.quantity)).toBe(7);
    const requestId = required('id do pedido enviado pela tela', newRequest.data?.[0]?.id);

    const managerContext = await browser.newContext();
    const managerPage = await managerContext.newPage();
    watchRenderWarnings(managerPage);
    await loginInBrowser(managerPage, MANAGER_EMAIL, MANAGER_PASSWORD);
    await expect(managerPage.getByRole('button', { name: /Unidade ativa/ })).toBeVisible({ timeout: 60_000 });
    await managerPage.goto(`${APP}/operacional/abastecimento`);
    await expect(managerPage.getByRole('heading', { name: 'Central de Abastecimento' })).toBeVisible({ timeout: 30_000 });
    await expect(managerPage.getByText('Solicitações das Lojas — caixa de entrada da Fábrica')).toBeVisible();
    await expect(managerPage.getByText('PLUMA-UI-QA', { exact: false }).first()).toBeVisible();
    await managerPage.getByRole('button', { name: 'Analisar origens' }).first().click();

    const secondStoreChoice = managerPage.locator('div.rounded.border')
      .filter({ hasText: 'Loja QA-03' })
      .filter({ has: managerPage.getByRole('button', { name: 'Atender desta origem' }) })
      .last();
    await expect(secondStoreChoice).toContainText('40');
    await secondStoreChoice.getByRole('button', { name: 'Atender desta origem' }).click();
    await expect(managerPage.getByText(/Origem definida: transferência criada/)).toBeVisible({ timeout: 20_000 });

    const finalized = await managerClient.from('supply_requests')
      .select('status, decided_source_kind, decided_source_branch_id, transfer_order_id')
      .eq('id', requestId).single();
    expect(finalized.error, finalized.error?.message).toBeNull();
    expect(finalized.data).toMatchObject({
      status: 'ATENDIDA',
      decided_source_kind: 'LOJA',
      decided_source_branch_id: secondStoreBranch,
    });
    const transferId = required('transfer_order_id', finalized.data?.transfer_order_id);
    const transfer = await managerClient.from('stock_transfer_orders')
      .select('origin_unit_id, destination_unit_id, current_status')
      .eq('id', transferId).single();
    expect(transfer.error, transfer.error?.message).toBeNull();
    expect(transfer.data).toMatchObject({
      origin_unit_id: secondStoreBranch,
      destination_unit_id: requesterBranch,
      current_status: 'APROVADA',
    });

    expect(renderWarnings, 'React não deve emitir avisos de nesting ou atualizar estado durante renderização').toEqual([]);
    expect(blockedProductionRequests, 'o E2E isolado não deve acessar Supabase fora do banco descartável').toEqual([]);
    await managerContext.close();
  });
});
