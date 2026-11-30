import path from 'node:path';

import { ADDON_DIR, MANTIS, SOURCE, clickMenu, expect, newTabs, sourcePage, storeUrl, test } from '../fixtures';

/* The context menu "Open “<selection>” in Mantis" of the installed add-on: what
 * its click handler (background.js) opens for a selection, and where. Firefox's
 * menu itself is browser UI that cannot be driven, so each test calls the
 * handler the way Firefox does, with the selected text of a real page and that
 * page's tab. */

const ISSUE = `${MANTIS}view.php?id=1234`;

test('the menu is registered when the add-on is installed', async ({ addon }) => {
  // update() fails for a menu id that does not exist.
  await expect(addon.background.evaluate(() => browser.contextMenus.update('noSuchMenu', {}))).rejects.toThrow();
  await addon.background.evaluate(() => browser.contextMenus.update('openInMantis', {}));
  expect(
    await addon.background.evaluate(() => [
      chrome.runtime.onStartup.hasListener(setUpMenu),
      chrome.contextMenus.onClicked.hasListener(handleMenuClick),
    ]),
  ).toEqual([true, true]);
});

// Firefox still has the menu when onInstalled fires after a browser update: the
// duplicate id must turn into an update of the menu.
test('setting the menu up again while it exists updates it', async ({ addon }) => {
  const calls = await addon.background.evaluate(async () => {
    const calls: unknown[] = [];
    const { create, update } = chrome.contextMenus;
    let settled = () => {};
    const created = new Promise<void>((resolve) => (settled = resolve));
    chrome.contextMenus.create = (props: object, done?: () => void) => (
      calls.push(['create', props]),
      create(props, () => (calls.push(['created', chrome.runtime.lastError?.message]), done?.(), settled()))
    );
    chrome.contextMenus.update = (id: string, props: object) => (calls.push(['update', id, props]), update(id, props));
    try {
      setUpMenu();
      await created;
    } finally {
      Object.assign(chrome.contextMenus, { create, update });
    }
    return calls;
  });
  const menu = { title: 'Open “%s” in Mantis', contexts: ['selection'] };
  expect(calls).toEqual([
    ['create', { id: 'openInMantis', ...menu }],
    ['created', 'The menu id openInMantis already exists in menus.create.'],
    ['update', 'openInMantis', menu],
  ]);
});

// What the menu is, and that Firefox firing onInstalled again (after a browser
// update) or onStartup (a restart) does not add a second one: background.js in a
// page with the stubbed API (stub.ts), which records the contextMenus calls.
test('onInstalled and onStartup create “Open “%s” in Mantis” for selections, or update it when it exists', async ({
  stubbedPage,
}) => {
  const page = await stubbedPage('options.html');
  await page.addScriptTag({ path: path.join(ADDON_DIR, 'data/background.js') });
  const calls = await page.evaluate(async () => {
    const w = window as any;
    await w.installed();
    await w.installed();
    await w.started();
    return w.menuCalls;
  });
  const menu = { title: 'Open “%s” in Mantis', contexts: ['selection'] };
  const create = ['create', { id: 'openInMantis', ...menu }];
  const update = ['update', 'openInMantis', menu];
  expect(calls).toEqual([create, create, update, create, update]);
});

test.describe('a configured add-on', () => {
  test.beforeEach(async ({ addon }) => {
    await storeUrl(addon, `${MANTIS}view.php?id=`);
  });

  for (const selection of [
    '1234',
    '#1234',
    '0001234',
    'Issue #1234: Fix login bug',
    '0001234: Fix login bug',
    'See #1234 and 56.',
  ]) {
    test(`“${selection}” opens issue 1234 next to its tab, in its container`, async ({ addon, context }) => {
      const { tab, selectionText } = await sourcePage(addon, context, selection);
      // Playwright's browser contexts are Firefox containers.
      expect(tab.cookieStoreId).not.toBe('firefox-default');
      const opened = context.waitForEvent('page');
      const [issue] = await newTabs(addon, () => clickMenu(addon, selectionText, tab));
      expect(issue).toMatchObject({
        windowId: tab.windowId,
        index: tab.index + 1,
        openerTabId: tab.id,
        cookieStoreId: tab.cookieStoreId,
      });
      await expect(await opened).toHaveURL(ISSUE);
    });
  }

  for (const selection of ['Issues 12 and 34', 'Fix login bug', '1e3']) {
    test(`“${selection}” opens the invalid-selection hint next to its tab`, async ({ addon, context }) => {
      const { tab, selectionText } = await sourcePage(addon, context, selection);
      const [hint] = await newTabs(addon, () => clickMenu(addon, selectionText, tab));
      expect(hint).toMatchObject({ windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });
      const page = await addon.page(addon.url('data/invalid_selection.html'));
      expect(await page.evaluate(() => document.querySelector('h1')!.textContent)).toBe('Invalid selection');
    });
  }

  test('a tab in a tab group opens the issue in the same group', async ({ addon, context }) => {
    const { tab, selectionText } = await sourcePage(addon, context);
    const groupId = await addon.background.evaluate((tabIds) => browser.tabs.group({ tabIds }), tab.id);
    const [issue] = await newTabs(addon, () => clickMenu(addon, selectionText, { ...tab, groupId }));
    expect(issue).toMatchObject({ groupId, index: tab.index + 1 });
  });

  // Without the "cookies" permission tabs.create cannot pick a container, so this
  // tab is in the default container (no route here: it shows an error page).
  test('a popup window opens the issue as a tab of a normal window', async ({ addon, context }) => {
    const { page } = await sourcePage(addon, context);
    const [popupTab] = await newTabs(addon, () =>
      Promise.all([
        context.waitForEvent('page'),
        page.evaluate((url) => window.open(url, '', 'popup,width=400,height=300'), SOURCE),
      ]),
    );
    expect(await addon.background.evaluate((id) => browser.windows.get(id), popupTab.windowId)).toMatchObject({
      type: 'popup',
    });
    const [issue] = await newTabs(addon, () => clickMenu(addon, '#1234', popupTab));
    expect(issue.windowId).not.toBe(popupTab.windowId);
    expect(await addon.background.evaluate((id) => browser.windows.get(id), issue.windowId)).toMatchObject({
      type: 'normal',
    });
    await expect.poll(() => addon.tabUrls()).toContain(ISSUE);
  });

  // E.g. a selection in a sidebar: Firefox passes no tab.
  test('a selection outside of a tab opens the issue in a new tab', async ({ addon, context }) => {
    await sourcePage(addon, context);
    const opened = await newTabs(addon, () => clickMenu(addon, '#1234', undefined));
    expect(opened).toHaveLength(1);
    expect(await addon.background.evaluate((id) => browser.windows.get(id), opened[0].windowId)).toMatchObject({
      type: 'normal',
    });
    await expect.poll(() => addon.tabUrls()).toContain(ISSUE);
  });

  // Tab id -1 (browser.tabs.TAB_ID_NONE): a tab-less place such as devtools. A
  // window that has closed since the click: windows.get fails.
  for (const [where, tab] of [
    ['outside of a tab (tab id -1)', { id: -1, index: -1, windowId: -1 }],
    ['in a window that has closed since', { id: 1, index: 0, windowId: 999999 }],
  ] as const) {
    test(`a selection ${where} opens the issue in a new tab`, async ({ addon, context }) => {
      await sourcePage(addon, context);
      const opened = await newTabs(addon, () => clickMenu(addon, '#1234', tab));
      expect(opened).toHaveLength(1);
      await expect.poll(() => addon.tabUrls()).toContain(ISSUE);
    });
  }

  test('another menu item of the browser is ignored', async ({ addon, context }) => {
    const { tab } = await sourcePage(addon, context);
    expect(await newTabs(addon, () => clickMenu(addon, '1234', tab, 'someOtherMenu'))).toEqual([]);
  });
});

for (const [state, url] of [
  ['not configured yet', undefined],
  ['configured with the v1.x placeholder', 'https://example.com/view.php?id='],
  ['configured with an unusable URL', 'mantis.example.com'],
] as const) {
  test(`${state}: the menu opens the options instead`, async ({ addon, context }) => {
    await storeUrl(addon, url);
    const { tab, selectionText } = await sourcePage(addon, context);
    expect(await newTabs(addon, () => clickMenu(addon, selectionText, tab))).toHaveLength(1);
    const options = await addon.page(addon.url('data/options.html'));
    expect(await options.evaluate(() => document.querySelector('h1')!.textContent)).toBe('Mantis Helper Options');
    // The placeholder counts as not configured; an unusable URL stays, to be corrected.
    expect(await options.evaluate(() => (document.getElementById('customUrl') as HTMLInputElement).value)).toBe(
      url === 'mantis.example.com' ? url : '',
    );
  });
}

test('configure the options, then open a selected issue', async ({ addon, context }) => {
  const { tab, selectionText } = await sourcePage(addon, context, 'Reported as #4711 yesterday');
  await clickMenu(addon, selectionText, tab);
  const options = await addon.page(addon.url('data/options.html'));
  // What typing the address and pressing Save does in the options tab.
  await options.evaluate((url) => {
    const input = document.getElementById('customUrl') as HTMLInputElement;
    input.value = url;
    input.dispatchEvent(new Event('input'));
    input.form!.requestSubmit();
  }, 'https://bugs.example.com/show_bug.php?bug_id=');
  await expect
    .poll(() => options.evaluate(() => document.getElementById('status')!.textContent))
    .toBe('Options saved.');
  expect(await addon.background.evaluate(() => browser.storage.sync.get('customUrl'))).toEqual({
    customUrl: 'https://bugs.example.com/show_bug.php?bug_id=',
  });
  const opened = context.waitForEvent('page');
  await clickMenu(addon, selectionText, tab);
  await expect(await opened).toHaveURL('https://bugs.example.com/show_bug.php?bug_id=4711');
});
