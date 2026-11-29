// AI images with any provider: Settings asks a key which models it can use (chat and image
// models), the model pickers list them, a test image, and the Director makes an image with a
// Nebius-style images API.
const fs = require('fs');
const { BASE, api, post, put, check, launch, getProject, LLM, LLM_LOG } = require('../lib.cjs');

const ROOT = LLM.replace(/\/v1$/, '');

(async () => {
  const fake = { id: 'fake', type: 'openai-compatible', name: 'Fake LLM', baseUrl: LLM, apiKey: 'test-key', models: ['fake-director'] };
  await put('/api/settings', { llm: { providers: [fake], main: { providerId: 'fake', model: 'fake-director' }, fast: { providerId: 'fake', model: 'fake-director' } }, agent: { autonomy: 'auto' }, images: { engine: 'auto', providerId: '', model: '' } });
  check((await api('/api/settings')).imageEngine === null, 'with no provider that makes images, AI images are off');
  const pid = (await post('/api/projects', { name: 'Images e2e', format: 'long' })).id;

  const { page, shot, finish } = await launch('images');
  await page.goto(`${BASE}/?project=${pid}`, { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'AI models' }).click();

  // 1) add Nebius, and ask which models the key can use
  await page.getByRole('button', { name: /Nebius Open models/ }).click();
  await page.locator('input[placeholder="https://…/v1"]').last().fill(`${ROOT}/nebius/v1`);
  await page.getByPlaceholder('Paste API key').last().fill('neb-key');
  await page.getByRole('button', { name: 'Fetch' }).last().click();
  await page.locator('[data-sonner-toast]').filter({ hasText: 'This key can use 2 chat models and 3 image models' }).waitFor({ timeout: 15000 });
  check(true, 'Fetch sorts what the key can use into chat and image models (an embedding model is left out)');
  check((await page.getByTestId('image-models').innerText()).includes('black-forest-labs/flux-schnell'), 'the image models are listed on the provider');

  // 2) the main model picker lists what the chosen provider's key can use
  await page.locator('select').first().selectOption({ label: 'Nebius' });
  await page.getByRole('button', { name: 'Choose Main model' }).click();
  const list = page.getByRole('listbox', { name: 'Main model' });
  await list.getByText('2 chat models from Nebius').waitFor({ timeout: 15000 });
  const options = await list.getByRole('option').allInnerTexts();
  check(options.join() === 'meta-llama/Llama-3.3-70B-Instruct,Qwen/Qwen3-235B-A22B', `picking a provider lists its chat models to choose from (${options.join(', ')})`);
  await page.getByRole('textbox', { name: 'Main model' }).fill('qwen');
  check((await list.getByRole('option').count()) === 1, 'typing filters the list');
  await list.getByRole('option', { name: 'Qwen/Qwen3-235B-A22B' }).click();
  check((await page.getByRole('textbox', { name: 'Main model' }).inputValue()) === 'Qwen/Qwen3-235B-A22B', 'a click picks the model');
  await shot('01-model-list');
  // back to the scripted model for the Director
  await page.locator('select').first().selectOption({ label: 'Fake LLM' });
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Keys are stored locally').waitFor({ timeout: 10000 });

  // 3) AI images: automatic finds Nebius; choose the provider and model, and test it
  await page.getByRole('button', { name: 'Media & search keys' }).click();
  const card = page.getByTestId('ai-images');
  check((await page.getByTestId('image-engine').innerText()).includes('Nebius · black-forest-labs/flux-dev'), `automatic uses a provider that makes images (${await page.getByTestId('image-engine').innerText()})`);
  await card.locator('select').first().selectOption('provider');
  await card.locator('select').nth(1).selectOption({ label: 'Nebius' });
  await card.getByRole('button', { name: 'Choose Image model' }).click();
  const imgList = page.getByRole('listbox', { name: 'Image model' });
  await imgList.getByText('3 image models from Nebius').waitFor({ timeout: 15000 });
  await imgList.getByRole('option', { name: 'black-forest-labs/flux-schnell' }).click();
  await card.getByRole('button', { name: /^Test/ }).click();
  await page.getByTestId('image-test-preview').waitFor({ timeout: 30000 });
  check(await card.getByText(/^Works/).isVisible(), 'Test makes a small image and shows it');
  await shot('02-images');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByTestId('image-engine').getByText('Nebius · black-forest-labs/flux-schnell').waitFor({ timeout: 10000 });
  check(true, 'saved: AI images use the chosen Nebius model');
  const bad = await post('/api/settings/test-image', { provider: { id: 'x', type: 'openai-compatible', name: 'Nebius', baseUrl: `${ROOT}/nebius/v1`, apiKey: 'wrong', models: [] }, model: 'black-forest-labs/flux-schnell' });
  check(!bad.ok && /401.*check the API key/.test(bad.error), `a wrong key is explained (${bad.error})`);
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // 4) the Director makes an image with it
  await page.getByRole('button', { name: /^Director/ }).click();
  const composer = page.getByPlaceholder(/Describe what you want/);
  await composer.click();
  await composer.fill('Generate an AI image of a coffee cup');
  await page.keyboard.press('Enter');
  await page.getByText(/Done\. Image created/).waitFor({ timeout: 60000 });
  const asset = (await getProject(pid)).assets.find((a) => a.origin === 'generated');
  check(asset && asset.meta.width === 320 && /flux-schnell/.test(asset.description), `the image is added to the project (${asset?.meta.width}x${asset?.meta.height}, "${asset?.description?.slice(0, 50)}")`);
  const call = fs.readFileSync(LLM_LOG, 'utf8').split('\n').filter((l) => l.includes('IMAGE')).pop() ?? '';
  check(/"model":"black-forest-labs\/flux-schnell","width":1344,"height":768,"format":"b64_json"/.test(call), 'Nebius is asked for a 16:9 FLUX image in its own format');
  await shot('03-director');

  await put('/api/settings', { llm: { providers: [fake], main: { providerId: 'fake', model: 'fake-director' }, fast: { providerId: 'fake', model: 'fake-director' } }, images: { engine: 'auto', providerId: '', model: '' } });
  await finish();
})().catch((e) => {
  console.error('SCRIPT FAILED', e);
  process.exit(1);
});
