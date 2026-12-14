import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openPdfPreview, openPdfPrintDialog, openPrintWindow } from "./browserPrint";

// A stand-in pop-up: renderPdfViewer writes into its document, and the test
// installs __printEmbeddedPdf the way the viewer's inline script would.
function fakePopup(printResults: boolean[] | null) {
    const print = vi.fn(() => (printResults ? printResults.shift() ?? true : true));
    const popup = {
        document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
        addEventListener: vi.fn(),
        focus: vi.fn(),
        onload: null as null | (() => void),
        __printEmbeddedPdf: printResults === null ? undefined : print,
    };
    return { popup, print };
}

describe("openPdfPrintDialog", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.spyOn(window.URL, "createObjectURL").mockReturnValue("blob:test");
        vi.spyOn(window.URL, "revokeObjectURL").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    const blob = new Blob(["%PDF"], { type: "application/pdf" });

    it("prints once when both the onload timer and the fallback timer fire", () => {
        const { popup, print } = fakePopup([]);
        expect(openPdfPrintDialog(blob, popup as unknown as Window)).toBe(true);

        popup.onload?.();
        vi.advanceTimersByTime(5000);

        expect(print).toHaveBeenCalledTimes(1);
    });

    it("prints once from the fallback when onload never fires", () => {
        const { popup, print } = fakePopup([]);
        openPdfPrintDialog(blob, popup as unknown as Window);

        vi.advanceTimersByTime(5000);

        expect(print).toHaveBeenCalledTimes(1);
    });

    it("retries from the fallback when the first attempt could not print", () => {
        const { popup, print } = fakePopup([false, true]);
        openPdfPrintDialog(blob, popup as unknown as Window);

        popup.onload?.();
        vi.advanceTimersByTime(1000);
        expect(print).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(4000);
        expect(print).toHaveBeenCalledTimes(2);
    });

    it("prints once when onload comes after the fallback timer", () => {
        const { popup, print } = fakePopup([]);
        openPdfPrintDialog(blob, popup as unknown as Window);

        vi.advanceTimersByTime(3000);
        popup.onload?.();
        vi.advanceTimersByTime(2000);

        expect(print).toHaveBeenCalledTimes(1);
    });
});

// escapeHtml is private; it is pinned through the two places it feeds: the
// title written by openPrintWindow and the title written by the PDF viewer.
describe("HTML escaping of window titles", () => {
    const escapedVia = (title: string) => {
        const popup = {
            document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
        };
        vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
        openPrintWindow(title);
        const html = popup.document.write.mock.calls[0][0] as string;
        const prefix = "<title>";
        const suffix = '</title><p style="font-family: sans-serif;">Preparing PDF...</p>';
        expect(html.startsWith(prefix)).toBe(true);
        expect(html.endsWith(suffix)).toBe(true);
        return html.slice(prefix.length, html.length - suffix.length);
    };

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const cases: Array<[string, string, string]> = [
        ["ampersand", "&", "&amp;"],
        ["less-than", "<", "&lt;"],
        ["greater-than", ">", "&gt;"],
        ["double quote", '"', "&quot;"],
        ["single quote", "'", "&#39;"],
        ["repeated <", "<<<", "&lt;&lt;&lt;"],
        ["repeated &", "&&&", "&amp;&amp;&amp;"],
        ["repeated double quote", '"""', "&quot;&quot;&quot;"],
        ["repeated single quote", "'''", "&#39;&#39;&#39;"],
        ["repeated >", ">>>", "&gt;&gt;&gt;"],
        [
            "mixed",
            `<a href="x" onclick='y'>Tom & Jerry</a>`,
            "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;Tom &amp; Jerry&lt;/a&gt;",
        ],
        ["existing entities", "&amp; &lt;", "&amp;amp; &amp;lt;"],
        [
            "regex-special characters",
            "$& $1 $$ . * \\ .* ^ + ? ( ) [ ] { } |",
            "$&amp; $1 $$ . * \\ .* ^ + ? ( ) [ ] { } |",
        ],
        ["dollar with specials", "$<$>$&", "$&lt;$&gt;$&amp;"],
        ["backslash before specials", "\\<\\&", "\\&lt;\\&amp;"],
        ["empty string", "", ""],
        ["plain text", "Lane 4 Warmup", "Lane 4 Warmup"],
    ];

    it.each(cases)("escapes %s", (_name, input, expected) => {
        expect(escapedVia(input)).toBe(expected);
    });

    it("escapes a long string completely", () => {
        const input = "a<b>&\"'".repeat(5000);
        const expected = "a&lt;b&gt;&amp;&quot;&#39;".repeat(5000);
        expect(escapedVia(input)).toBe(expected);
    });

    it("escapes the viewer title in every place it is written", () => {
        const popup = {
            document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
            addEventListener: vi.fn(),
        };
        vi.spyOn(window.URL, "createObjectURL").mockReturnValue("blob:test");
        vi.spyOn(window.URL, "revokeObjectURL").mockImplementation(() => {});
        const blob = new Blob(["%PDF"], { type: "application/pdf" });
        expect(
            openPdfPreview(blob, { title: `<<&amp;>> "q" 'r'` }, popup as unknown as Window),
        ).toBe(true);
        const html = popup.document.write.mock.calls[0][0] as string;
        const safe = "&lt;&lt;&amp;amp;&gt;&gt; &quot;q&quot; &#39;r&#39;";
        expect(html).toContain(`<title>${safe}</title>`);
        expect(html).toContain(`<div class="viewer-title">${safe}</div>`);
        expect(html).toContain(`title="${safe}"></iframe>`);
    });
});
