const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { URL } = require("node:url");
const ts = require("typescript");
function load(path, imports = {}, globals = {}) {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(require.resolve(path), "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    { exports, require: (id) => imports[id], URL, ...globals },
  );
  return exports;
}
const identifiers = load("../src/utils/identifierPatterns.ts");
const { Utils, AttachmentSaveError } = load("../src/utils/utils.ts", {
  "./popup": {},
  "./identifierPatterns": identifiers,
});
let nextID = 1;
const item = (doi = "10.1038/s41567-025-02822-y") => ({
  id: nextID++,
  libraryID: 1,
  isRegularItem: () => true,
  getDisplayTitle: () => "Test article",
  getField: (field) => (field === "DOI" ? doi : "10.1016/j.scib.2023.01.001"),
  getBestAttachments: async () => [],
});
test("issue 85: full DOI, URL and DOI label never produce truncated candidates", () => {
  const doi = "10.1038/s41567-025-02822-y";
  for (const text of [
    doi,
    `http://dx.doi.org/${doi}`,
    `https://doi.org/${doi}`,
    `DOI: ${doi}`,
  ]) {
    assert.deepEqual(Array.from(identifiers.matchDOIs(text)), [doi]);
  }
});
test("explicit DOI wins over other identifiers and case variants deduplicate", async () => {
  assert.deepEqual(Array.from(await Utils.extractDOIs(item())), [
    "10.1038/s41567-025-02822-y",
  ]);
  assert.equal(
    identifiers.matchDOIs("10.48550/ARXIV.2205.11462 10.48550/arxiv.2205.11462")
      .length,
    1,
  );
});
test("missing DOI still falls back to URL and preserves complete letter suffixes", async () => {
  const doi = "10.1038/s41567-025-02822-y";
  const entry = item("");
  entry.getField = (field) => (field === "url" ? `https://doi.org/${doi}` : "");
  assert.deepEqual(Array.from(await Utils.extractDOIs(entry)), [doi]);
});
const resolver = load("../src/modules/CustomResolver.ts");
const blockedPage = load("../src/modules/blockedPage.ts");
const records = (prefs, now) =>
  load(
    "../src/modules/PublisherRecords.ts",
    {
      "../utils/prefs": {
        getPref: (key) => prefs[key],
        setPref: (key, value) => (prefs[key] = value),
      },
    },
    now ? { Date: { now } } : {},
  ).PublisherRecords;
const articlePage = load("../src/modules/ArticlePage.ts", {
  "./blockedPage": blockedPage,
});
function harness(
  request,
  { urls, attach, library, openAccess, article, matches = true, prefs = {} } = {},
) {
  const browser = [],
    summaries = [],
    articles = [],
    methods = [],
    delays = [],
    windows = [],
    calls = [],
    imports = [];
  const ui = {
    ...Utils,
    extractDOIs: Utils.extractDOIs,
    matchesItem: async () => matches,
    hasFullText: Utils.hasFullText,
    attachRemotePDF: async (url, it, state) => {
      imports.push(url.href);
      return attach ? attach(state) : true;
    },
    showPopWin: (title, text, type, closeTime) => {
      const w = {
        title,
        lineText: text,
        closeTime,
        closed: false,
        updates: [],
        lines: [],
        addDescription(line) {
          this.lines.push(line);
        },
        changeLine(line) {
          this.updates.push(line);
        },
        createLine(line) {
          this.lineText = line.text;
          return this;
        },
        show() {
          return this;
        },
      };
      w.win = {
        close() {
          w.closed = true;
        },
      };
      (title === "popwin-summarytitle" ? summaries : windows).push(w);
      return w;
    },
  };
  const { SciHubFetcher } = load(
    "../src/modules/SciHubFetcher.ts",
    {
      "../utils/prefs": { getPref: (key) => prefs[key] },
      "../utils/locale": {
        getString: (key, options) =>
          options ? JSON.stringify(options.args) : key,
      },
      "../../package.json": { config: { addonName: "Sci-PDF" } },
      "../utils/utils": { Utils: ui, AttachmentSaveError },
      "./CustomResolver": resolver,
      "./BrowserAssist": {
        BrowserAssist: { start: async (items) => browser.push(items.length) },
      },
      "./PublisherRecords": {
        PublisherRecords: records(prefs),
      },
      "./ArticlePage": articlePage,
      "./blockedPage": blockedPage,
      "./CustomResolverManager": {
        CustomResolverManager: {
          shared: {
            customResolvers: (
              urls ?? ["https://a.example/{doi}", "https://b.example/{doi}"]
            ).map((url) => ({ url })),
          },
        },
      },
    },
    {
      Zotero: {
        debug() {},
        logError() {},
        Attachments: {
          getFileResolvers: (it, m) => (methods.push(Array.from(m)), []),
          addFileFromURLs: async (it, resolvers, options) => {
            await options.onBeforeRequest();
            return openAccess ? openAccess(it) : false;
          },
        },
        Libraries: {
          get: () => library ?? { editable: true, filesEditable: true },
        },
        HTTP: {
          request: async (method, url, options) => {
            // The article page; the tests below are about the sites.
            if (url.startsWith("https://doi.org/")) {
              articles.push(url);
              return article ? article(url) : page(404);
            }
            calls.push({ url, options });
            return request({ url, options, windows, calls });
          },
        },
      },
      setTimeout: (fn, ms) => {
        delays.push(ms);
        fn();
      },
      clearTimeout() {},
    },
  );
  return {
    run: (items, skip = false) => SciHubFetcher.updateItems(items, skip),
    fetcher: SciHubFetcher,
    summaries,
    browser,
    articles,
    methods,
    delays,
    windows,
    calls,
    imports,
  };
}
const page = (status, found = false) => ({
  status,
  statusText: String(status),
  responseXML: {
    querySelector: (selector) =>
      selector === "#pdf"
        ? found
          ? { getAttribute: () => "https://pdf.example/test.pdf" }
          : null
        : { innerHTML: "Please try to search again using DOI" },
  },
});
test("502 advances to the next mirror with bounded requests and persistent progress", async () => {
  const h = harness(({ calls, options }) => {
    assert.equal(options.timeout, 15000);
    assert.equal(options.errorDelayMax, 0);
    assert.equal(options.successCodes, false);
    return calls.length === 1 ? page(502) : page(200, true);
  });
  await h.run([item()]);
  assert.equal(h.calls.length, 2);
  assert.ok(h.calls.every((c) => c.url.endsWith("02822-y")));
  assert.equal(h.windows[0].closeTime, 0);
  assert.equal(h.windows[0].updates.length, 3); // open access, two sites
  assert.equal(h.windows[0].closed, true);
  assert.equal(h.windows.at(-1).title, "popwin-fetchsuccess");
  assert.equal(h.imports.length, 1);
});
test("click cancellation aborts the request and stops remaining mirrors and items", async () => {
  let aborted = false;
  const h = harness(
    ({ options, windows }) =>
      new Promise((resolve, reject) => {
        options.cancellerReceiver(() => {
          aborted = true;
          reject(new Error("cancelled"));
        });
        windows[0].win.close();
      }),
  );
  await h.run([item(), item()]);
  assert.equal(aborted, true);
  assert.equal(h.calls.length, 1);
  assert.equal(h.imports.length, 0);
  assert.equal(h.windows.at(-1).title, "popwin-cancelled");
});
test("throttled hosts are not revisited for later items", async () => {
  const h = harness(() => page(429));
  await h.run([item(), item()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.windows.at(-1).title, "popwin-fetchfailed");
});
test("timeout does not block remaining mirrors and is not reported as PDF absent", async () => {
  const h = harness(({ calls }) => {
    if (calls.length === 1) throw new Error("timeout");
    return page(200);
  });
  await h.run([item()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.windows.at(-1).title, "popwin-fetchfailed");
});
test("normal progress cleanup does not cancel the next item", async () => {
  const h = harness(() => page(200, true));
  await h.run([item(), item()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.imports.length, 2);
  assert.equal(
    h.windows.filter((w) => w.title === "popwin-fetchsuccess").length,
    2,
  );
});
test("cancellation after response completion prevents attachment import", async () => {
  const h = harness(({ windows }) => {
    windows[0].win.close();
    return page(200, true);
  });
  await h.run([item(), item()]);
  assert.equal(h.calls.length, 1);
  assert.equal(h.imports.length, 0);
  assert.equal(h.windows.at(-1).title, "popwin-cancelled");
});
test("all mirrors explicitly missing the PDF produce the not-found result", async () => {
  const h = harness(() => page(200));
  await h.run([item()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.windows.at(-1).title, "popwin-pdfnotavaliable");
});
test("Sci-Net layout with div.pdf iframe[src] downloads the relative PDF URL", async () => {
  const h = harness(() => ({
    status: 200,
    statusText: "OK",
    responseXML: {
      querySelector: (selector) =>
        selector === "div.pdf iframe[src]"
          ? { getAttribute: () => "/storage/2024/test.pdf" }
          : null,
    },
  }));
  await h.run([item()]);
  assert.equal(h.windows.at(-1).title, "popwin-fetchsuccess");
  assert.equal(h.imports.length, 1);
  assert.ok(h.imports[0].endsWith("/storage/2024/test.pdf"));
});
test("Cloudflare Turnstile 200 page is reported as blocked instead of Unknown Error", async () => {
  const h = harness(() => ({
    status: 200,
    statusText: "OK",
    responseXML: {
      querySelector: (selector) =>
        selector === "body"
          ? { innerHTML: '<div class="cf-turnstile">Verification - Sci-Hub</div>' }
          : null,
    },
  }));
  await h.run([item()]);
  assert.equal(h.windows.at(-1).title, "popwin-fetchfailed");
  assert.match(h.windows.at(-1).lineText || "", /popwin-verification/);
});

test("DOI forms: SICI, punctuation, brackets, encoded and publisher URLs", () => {
  const sici = "10.1002/(SICI)1097-4636(199823)43:4<313::AID-JBM1>3.0.CO;2-X";
  for (const [text, doi] of [
    [sici, sici],
    [`https://doi.org/${encodeURIComponent(sici)}`, sici],
    ["see 10.1000/abc, and", "10.1000/abc"],
    ["(10.1000/abc).", "10.1000/abc"],
    ["10.1016/0022(94)90001-9", "10.1016/0022(94)90001-9"],
    ["https://x.org/doi/10.1002/adma.1/epdf", "10.1002/adma.1"],
    ["https://x.org/doi/pdf/10.1021/a.0c1.pdf?x=1", "10.1021/a.0c1"],
    ["https://x.org/a?id=10.1371/j.p.1&type=printable", "10.1371/j.p.1"],
    ["https://x.org/10.1038%2Fnature12345", "10.1038/nature12345"],
  ]) {
    assert.deepEqual(Array.from(identifiers.matchDOIs(text)), [doi], text);
  }
});
test("DOIs of other papers in title, Extra or attachments are not used", async () => {
  const entry = item("");
  const fields = { title: "On 10.1000/a", extra: "Comment on: 10.1000/b" };
  entry.getField = (f) => fields[f] || "";
  entry.getBestAttachments = async () => [
    { getField: () => "https://doi.org/10.1000/c" },
  ];
  assert.equal((await Utils.extractDOIs(entry)).length, 0);
  fields.extra += "\nDOI: 10.1000/own";
  assert.deepEqual(Array.from(await Utils.extractDOIs(entry)), ["10.1000/own"]);
});
test("items with a PDF are skipped and overlapping runs do not duplicate", async () => {
  const h = harness(() => page(200, true));
  const has = item();
  has.getBestAttachments = async () => [{ isPDFAttachment: () => true }];
  await h.run([has], true);
  assert.equal(h.calls.length, 0);
  assert.equal(h.windows.length, 1);
  const one = item();
  await Promise.all([h.run([one], true), h.run([one], true)]);
  assert.equal(h.imports.length, 1);
  await h.run([one], false);
  assert.equal(h.imports.length, 2);
});
test("read-only libraries and an empty URL list make no request", async () => {
  const ro = harness(() => page(200, true), {
    library: { editable: true, filesEditable: false },
  });
  await ro.run([item()]);
  const none = harness(() => page(200, true), { urls: ["a.example/{doi}"] });
  await none.run([item()]);
  assert.equal(ro.calls.length + none.calls.length, 0);
  assert.match(none.windows.at(-1).lineText, /popwin-nomirror/);
});
test("the whole URL template is used and special characters are encoded", async () => {
  const h = harness(() => page(200, true), {
    urls: ["https://a.example/?q={doi}&x=1"],
  });
  await h.run([item("10.1000/a#b")]);
  assert.equal(h.calls[0].url, "https://a.example/?q=10.1000/a%23b&x=1");
});
test("a save error stops the item; a file-server error does not block the site", async () => {
  const save = harness(() => page(200, true), {
    attach: () => {
      throw new AttachmentSaveError("disk full");
    },
  });
  await save.run([item()]);
  assert.equal(save.imports.length, 1);
  assert.match(save.windows.at(-1).lineText, /disk full/);
  const server = harness(() => page(200, true), {
    attach: () => {
      throw Object.assign(new Error("HTTP 403"), { status: 403 });
    },
  });
  await server.run([item(), item()]);
  assert.equal(server.calls.length, 4);
});
test("shutdown stops the batch; an attached PDF is reported as success", async () => {
  const h = harness(() => page(200, true), {
    attach: () => {
      h.fetcher.cancelAll();
      return true;
    },
  });
  await h.run([item(), item()]);
  assert.equal(h.calls.length, 1);
  assert.equal(h.windows.at(-1).title, "popwin-fetchsuccess");
});
test("verification page with an iframe is blocked, not imported", async () => {
  const h = harness(() => ({
    status: 200,
    responseXML: {
      querySelector: (s) =>
        s === "body"
          ? { innerHTML: '<div class="cf-turnstile"><iframe src="x">' }
          : s === "iframe[src]"
            ? { getAttribute: () => "https://c.example/x" }
            : null,
    },
  }));
  await h.run([item()]);
  assert.equal(h.imports.length, 0);
});
test("download: bounded retries, Zotero file name, nothing left after cancel", async () => {
  for (const cancel of [false, true]) {
    const state = { cancelled: false };
    let options, created, removed = false;
    const directory = {
      path: "/tmp-x",
      clone: () => ({
        path: "/tmp-x",
        append(name) {
          this.path += `/${name}`;
        },
      }),
      exists: () => !created,
      remove: () => (removed = true),
    };
    const { Utils: U } = load(
      "../src/utils/utils.ts",
      { "./identifierPatterns": identifiers, "./popup": {} },
      {
        Zotero: {
          getString: () => "Full Text",
          Attachments: {
            getFileBaseNameFromItem: () => "Wu - 2026 - Title",
            createTemporaryStorageDirectory: async () => directory,
            downloadFile: async (url, path, o) => {
              options = { path, ...o };
              state.cancelled = cancel;
            },
            createURLAttachmentFromTemporaryStorageDirectory: async (o) =>
              (created = { ...o, id: 9 }),
          },
        },
      },
    );
    const url = new URL("https://x.org/1.pdf");
    assert.equal(!!(await U.attachRemotePDF(url, item(), state)), !cancel);
    assert.equal(created?.title, cancel ? undefined : "Full Text");
    assert.equal(options.errorDelayMax, 0);
    assert.equal(options.noRetryOnThrottle, true);
    assert.equal(options.enforceFileType, true);
    assert.equal(options.path, "/tmp-x/Wu - 2026 - Title.pdf");
    assert.equal(created?.filename, cancel ? undefined : "Wu - 2026 - Title.pdf");
    assert.equal(removed, cancel);
  }
});

test("open access comes first and works without DOI or site", async () => {
  const h = harness(() => page(200, true), {
    urls: [],
    openAccess: () => ({ getField: () => "Accepted Version" }),
  });
  await h.run([item("")]);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.methods, [["oa"]]);
  assert.equal(h.windows.at(-1).title, "popwin-fetchsuccess");
  assert.match(h.windows.at(-1).lineText, /Accepted Version/);
  const p = harness(() => page(200, true), { prefs: { publisherFirst: true } });
  await p.run([item()]);
  assert.deepEqual(p.methods, [["doi", "url", "oa"]]);
  assert.equal(p.calls.length, 1);
});
test("a failing open-access lookup falls through to the sites", async () => {
  const h = harness(() => page(200, true), {
    openAccess: () => {
      throw new Error("offline");
    },
  });
  await h.run([item()]);
  assert.equal(h.imports.length, 1);
});
test("unreachable sites are dropped after two failures; requests are spaced", async () => {
  const h = harness(({ url }) => {
    if (url.includes("a.example")) throw new Error("timeout");
    return page(200, true);
  });
  await h.run([item(), item(), item(), item()]);
  assert.equal(h.calls.filter((c) => c.url.includes("a.example")).length, 2);
  assert.equal(h.imports.length, 4);
  assert.ok(h.delays.length >= 3 && h.delays.every((d) => d > 0 && d <= 1000));
  const zero = harness(() => page(0));
  await zero.run([item()]);
  assert.match(zero.windows.at(-1).lineText, /popwin-noconnection/);
});
test("a possible wrong paper is kept with a warning; the summary lists problems", async () => {
  const h = harness(() => page(200, true), { matches: false });
  await h.run([item(), item()]);
  assert.equal(h.imports.length, 2);
  assert.equal(h.windows.at(-1).title, "popwin-mismatchtitle");
  assert.equal(h.windows.at(-1).closeTime, 0);
  assert.equal(h.summaries.length, 1);
  assert.equal(h.summaries[0].lines.length, 2);
  assert.match(h.summaries[0].lineText, /"attached":2,"failed":0,"left":0/);
});
test("verification marker in the page title only is recognised", async () => {
  const h = harness(() => ({
    status: 200,
    responseXML: {
      documentElement: { innerHTML: "<title>Just a moment...</title>" },
      querySelector: (s) => (s === "body" ? { innerHTML: "<p>x</p>" } : null),
    },
  }));
  await h.run([item()]);
  assert.match(h.windows.at(-1).lineText, /popwin-verification/);
});
test("matching the PDF text with the item", () => {
  const match = (text, title, doi) => Utils.textMatchesItem(text, title, doi);
  const filler = "lorem ipsum dolor sit amet consectetur ".repeat(10);
  const title = "Thermal boundary conductance across bonded interfaces";
  assert.equal(match(filler + "THERMAL BOUND- ARY conductance of interfaces", title), true);
  assert.equal(match(filler, title, "10.1000/abc"), false);
  assert.equal(match(`${filler} doi: 10.1000/ABC`, title, "10.1000/abc"), true);
  assert.equal(match("short", title), null);
  assert.equal(match(filler, "On GaN"), null);
  assert.equal(match(filler, "键合界面热导的分子动力学研究 InP Si 界面"), null);
});

// Just enough of a document for the link rules.
const element = (attributes, textContent = "", section = "") => ({
  textContent,
  getAttribute: (name) => attributes[name] ?? null,
  closest: () => (section ? {} : null),
});
const documentWith = (elements, html = "") => ({
  documentElement: { innerHTML: html },
  querySelector: (s) =>
    s.startsWith("meta") ? (elements.meta?.[0] ?? null) : null,
  querySelectorAll: (s) =>
    s.startsWith("meta")
      ? (elements.meta ?? [])
      : s === "a[href]"
        ? (elements.a ?? [])
        : s === "iframe[src]"
          ? (elements.iframe ?? [])
          : [],
});
const hrefs = (urls) => Array.from(urls, (u) => u.href);
test("PDF button: publisher tag first, no supplements or cited papers", () => {
  const doc = documentWith({
    meta: [element({ content: "/content/1.pdf" })],
    a: [
      element({ href: "/suppl/1.pdf" }, "PDF"),
      element({ href: "https://other.org/2.pdf" }, "PDF", "references"),
      element({ href: "/view/1" }, "Download PDF"),
      element({ href: "/about" }, "About"),
      element({ href: "javascript:void(0)" }, "PDF"),
    ],
  });
  assert.deepEqual(
    hrefs(articlePage.findPDFLinks(doc, "https://j.org/article/1")),
    ["https://j.org/content/1.pdf", "https://j.org/view/1"],
  );
});
test("PDF shown inside the opened page, also through a viewer address", () => {
  const inner = (src) =>
    articlePage.findEmbeddedPDF(
      documentWith({ iframe: [element({ src })] }),
      "https://j.org/view/1",
    )?.href;
  assert.equal(inner("/files/1.pdf"), "https://j.org/files/1.pdf");
  assert.equal(inner("/v.html?file=%2Ff%2F1.pdf"), "https://j.org/f/1.pdf");
  assert.equal(inner("https://ads.org/x"), undefined);
});
test("the article page is followed before the sites are asked", async () => {
  const h = harness(() => page(200, true), {
    article: (url) => ({
      status: 200,
      responseURL: "https://j.org/article/1",
      responseXML: documentWith({ meta: [element({ content: "/1.pdf" })] }),
    }),
  });
  await h.run([item()]);
  assert.deepEqual(h.imports, ["https://j.org/1.pdf"]);
  assert.equal(h.calls.length, 0);
});
test("verification at the publisher: asked once per publisher, browser suggested", async () => {
  const h = harness(() => page(200), {
    article: () => ({
      status: 403,
      responseXML: documentWith({}, "<title>Just a moment...</title>"),
    }),
  });
  await h.run([item(), item(), item("10.1021/x1")]);
  assert.equal(h.articles.length, 2);
  assert.equal(h.imports.length, 0);
  const results = h.windows.filter((w) => /usebrowser/.test(w.lineText));
  assert.equal(results.length, 3);
  assert.deepEqual(h.browser, [3]);
});

test("publishers that ask for verification are remembered and not asked again", async () => {
  const prefs = {};
  const options = {
    prefs,
    article: () => ({ status: 403, responseXML: documentWith({}) }),
  };
  const first = harness(() => page(200), options);
  await first.run([item("10.1021/x1")]);
  assert.equal(first.articles.length, 1);
  const second = harness(() => page(200), {
    ...options,
    prefs: { ...prefs, continueInBrowser: false },
  });
  await second.run([item("10.1021/x2")]);
  assert.equal(second.articles.length, 0);
  assert.match(second.windows.at(-1).lineText, /usebrowser/);
  assert.deepEqual(second.browser, []);
});
test("publisher records: dates only, they expire and can be cleared", () => {
  const prefs = {};
  let now = 1e12;
  const r = records(prefs, () => now);
  assert.equal(r.keyOf("10.1021/x", ""), "10.1021");
  assert.equal(r.keyOf(undefined, "https://j.org/a"), "j.org");
  assert.equal(r.keyOf(undefined, "nonsense"), "");
  r.mark("10.1021", "asks");
  r.mark("10.1021", "verified");
  assert.deepEqual(JSON.parse(prefs.publishers), {
    10.1021: { asks: now, verified: now },
  });
  assert.equal(r.recentlyVerified("10.1021"), true);
  now += 31 * 60 * 1000;
  assert.equal(r.recentlyVerified("10.1021"), false);
  assert.equal(r.asksForVerification("10.1021"), true);
  now += 30 * 24 * 60 * 60 * 1000;
  assert.equal(r.asksForVerification("10.1021"), false);
  r.mark("10.1063", "asks");
  assert.deepEqual(Array.from(r.list()), ["10.1063"]);
  assert.equal(prefs.publishers.includes("10.1021"), false);
  r.clear();
  assert.equal(r.list().length, 0);
  prefs.publishers = "{bad";
  assert.equal(r.asksForVerification("10.1063"), false);
});

test("reading a file starts Zotero's PDF worker first; errors give no text", async () => {
  let started = false;
  const worker = {
    _enqueue: async (fn) => ((started = true), fn()),
    _query: async (action, data) => {
      assert.equal(started, true);
      return { text: `${action} ${data.maxPages}` };
    },
  };
  const { Utils: U } = load(
    "../src/utils/utils.ts",
    { "./identifierPatterns": identifiers, "./popup": {} },
    {
      Uint8Array,
      IOUtils: {
        read: async (path) => {
          if (path === "/missing") throw new Error("missing");
          return new Uint8Array(4);
        },
      },
      Zotero: { PDFWorker: worker, logError() {} },
    },
  );
  assert.equal(await U.textOfFile("/a.pdf"), "pdf.getFulltext 2");
  assert.equal(await U.textOfFile("/missing"), "");
});
