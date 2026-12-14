// No web server, analytics or saved search history.
(() => {
    const menu = document.getElementById("menu");
    const chapters = document.getElementById("chapters");
    const search = document.querySelector("dialog");
    const query = document.getElementById("query");
    const results = document.getElementById("results");
    const find = document.getElementById("find");
    const navLinks = Array.from(document.querySelectorAll(".toc a:not(.top-link)"));
    const headings = navLinks.map(link => document.getElementById(link.hash.slice(1)));

    function showMenu(open) {
        menu.setAttribute("aria-expanded", open);
        chapters.classList.toggle("shown", open);
    }
    menu.onclick = () => showMenu(!chapters.classList.contains("shown"));
    for (const event of ["click", "focusin"]) {
        document.addEventListener(event, e => {
            if (!chapters.contains(e.target) && !menu.contains(e.target)) showMenu(false);
        });
    }
    document.getElementById("print").onclick = () => window.print();

    const promptCode = document.querySelector("#prompt-for-the-coordinator ~ pre code");
    if (promptCode) {
        const controls = document.createElement("div");
        controls.className = "prompt-tools";
        const copy = document.createElement("button");
        copy.type = "button";
        copy.textContent = "Copy prompt";
        const status = document.createElement("span");
        status.setAttribute("role", "status");
        controls.append(copy, status);
        promptCode.closest("pre").before(controls);
        copy.onclick = async () => {
            try {
                await navigator.clipboard.writeText(promptCode.textContent.trim());
                status.textContent = "Copied to clipboard.";
            } catch {
                // Some browsers deny clipboard writes on local files.
                const range = document.createRange();
                range.selectNodeContents(promptCode);
                const selection = window.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
                status.textContent = "Prompt selected. Use your device’s Copy command.";
            }
        };
    }

    function showSection() {
        const atBottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 3;
        let current = 0;
        headings.forEach((h, i) => {
            if (atBottom || h.getBoundingClientRect().top <= 122) current = i;
        });
        navLinks.forEach((a, i) => {
            if (i === current) a.setAttribute("aria-current", "location");
            else a.removeAttribute("aria-current");
        });
    }
    window.addEventListener("scroll", showSection, {passive: true});
    window.addEventListener("resize", showSection);
    window.addEventListener("load", showSection);
    showSection();

    function showResults() {
        const words = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
        results.replaceChildren();
        const matches = [];
        for (const [url, page, heading, text] of sections) {
            const title = heading.toLowerCase();
            const body = (page + " " + text).toLowerCase();
            if (words.length === 0 && page !== heading) continue;
            if (!words.every(w => title.includes(w) || body.includes(w))) continue;
            const score = words.filter(w => title.includes(w)).length;
            matches.push({url, page, heading, text, score});
        }
        matches.sort((a, b) => b.score - a.score);
        if (!matches.length) {
            results.textContent = "No results. Try a topic such as attendance, staffing or CSV.";
        }
        for (const item of matches) {
            const link = document.createElement("a");
            link.href = item.url;
            const chapter = document.createElement("small");
            chapter.textContent = item.page;
            if (item.page !== item.heading) link.append(chapter);
            const name = document.createElement("strong");
            name.textContent = item.heading;
            link.append(name);
            if (words.length) {
                const content = item.text.toLowerCase();
                const term = words.find(w => content.includes(w));
                const start = term ? Math.max(0, content.indexOf(term) - 45) : 0;
                const excerpt = document.createElement("span");
                excerpt.textContent = (start ? "…" : "") + item.text.slice(start, start + 146).trim()
                    + (item.text.length > start + 146 ? "…" : "");
                link.append(excerpt);
            }
            link.onclick = () => search.close();
            results.append(link);
        }
        results.scrollTop = 0;
    }
    find.onclick = () => {
        showMenu(false);
        query.value = "";
        showResults();
        search.showModal();
        query.focus();
    };
    query.oninput = showResults;
    document.getElementById("close").onclick = () => search.close();
    search.onclick = e => { if (e.target === search) search.close(); };
    document.addEventListener("keydown", e => {
        if (!search.open) {
            if (e.key === "/" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) {
                e.preventDefault();
                find.click();
            } else if (e.key === "Escape" && chapters.classList.contains("shown")) {
                showMenu(false);
                menu.focus();
            }
            return;
        }
        const active = document.activeElement;
        if (e.key === "Enter" && active === query) results.firstElementChild?.click();
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (e.key === "ArrowDown") {
                (results.contains(active) ? active.nextElementSibling : results.firstElementChild)?.focus();
            } else {
                (results.contains(active) && active.previousElementSibling || query).focus();
            }
        }
    });
})();
