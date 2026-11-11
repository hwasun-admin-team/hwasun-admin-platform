import { expect, test, type Locator, type Page } from '@playwright/test';

function opaqueRGB(value: string): number[] {
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(value);
  if (!match || (match[4] !== undefined && Number(match[4]) !== 1)) throw new Error('Focused color checks require opaque RGB colors.');
  return match.slice(1, 4).map(Number);
}

function contrast(foreground: string, background: string): number {
  const luminance = (color: string) => opaqueRGB(color).map(value => {
    const s = value / 255;
    return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

async function colors(control: Locator) {
  return control.evaluate(element => {
    const style = getComputedStyle(element);
    let ancestor = element.parentElement;
    let surround = 'rgb(255, 255, 255)';
    while (ancestor) {
      const background = getComputedStyle(ancestor).backgroundColor;
      if (background !== 'rgba(0, 0, 0, 0)' && background !== 'transparent') { surround = background; break; }
      ancestor = ancestor.parentElement;
    }
    return { foreground: style.color, background: style.backgroundColor, outline: style.outlineStyle, outlineColor: style.outlineColor, outlineWidth: parseFloat(style.outlineWidth), surround };
  });
}

async function keyboardFocus(page: Page, input: Locator) {
  for (let n = 0; n < 100; n++) {
    await page.keyboard.press('Tab');
    if (await input.evaluate(element => document.activeElement === element)) return;
  }
  throw new Error('Document input was not reachable through keyboard navigation.');
}

test('document color edits keep readable, keyboard-accessible real-file controls', async ({ page, context }) => {
  const outsideHosts: string[] = [], errors: string[] = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(url.hostname)) return route.continue();
    outsideHosts.push(url.hostname);
    return route.abort();
  });
  page.on('pageerror', error => errors.push(error.message));
  const response = await page.goto('/?view=education-journal');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: '교육일지 작업실', exact: true })).toBeVisible();
  await expect(page.locator('#identity')).toHaveCount(0);
  await expect(page.locator('#document-list')).toContainText('등록된 문서가 없습니다.');
  await expect(page.locator('#document-canvas iframe')).toHaveCount(0);
  await expect(page.locator('#document-save')).toBeDisabled();
  await expect(page.locator('#document-dropzone')).toHaveAttribute('data-document-import-zone', '');

  const controls = [
    { label: page.locator('.document-toolbar > .document-open.primary'), input: page.locator('#document-upload') },
    { label: page.locator('.document-library-open'), input: page.locator('#document-library-upload') },
  ];
  for (const { label, input } of controls) {
    await expect(label).toBeVisible();
    await expect(input).toBeEnabled();
    await expect(input).toHaveAttribute('type', 'file');
    await expect(input).toHaveAttribute('accept', '.hwp,.hwpx,.pdf');
    expect(await input.evaluate(element => (element as HTMLInputElement).multiple)).toBe(true);
    await page.mouse.move(0, 0);
    const normal = await colors(label);
    expect(contrast(normal.foreground, normal.background)).toBeGreaterThanOrEqual(4.5);
    await label.hover();
    const hover = await colors(label);
    expect(contrast(hover.foreground, hover.background)).toBeGreaterThanOrEqual(4.5);
    await page.mouse.move(0, 0);
    await keyboardFocus(page, input);
    const focus = await colors(label);
    expect(contrast(focus.foreground, focus.background)).toBeGreaterThanOrEqual(4.5);
    expect(focus.outline).toBe('solid');
    expect(focus.outlineWidth).toBeGreaterThanOrEqual(2);
    expect(contrast(focus.outlineColor, focus.surround)).toBeGreaterThanOrEqual(3);
    const bounds = await label.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  }
  expect(outsideHosts).toEqual([]);
  expect(errors).toEqual([]);
});
