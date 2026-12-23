const search = document.querySelector('#search');
const group = document.querySelector('select');
const rows = [...document.querySelectorAll('#entries a')].map(row => ({
    row,
    text: (row.textContent + ' ' + row.dataset.search).toLowerCase(),
}));

function filter() {
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    let count = 0;
    for (const { row, text } of rows) {
        row.hidden = (group.value && row.dataset.section !== group.value) || !terms.every(term => text.includes(term));
        if (!row.hidden) count++;
    }
    document.querySelector('#featured').hidden = Boolean(search.value || group.value);
    document.querySelector('#count').textContent = count + (count === 1 ? ' document' : ' documents');
    document.querySelector('#empty').hidden = count > 0;
}

search.addEventListener('input', filter);
group.addEventListener('change', filter);
window.addEventListener('pageshow', filter);
document.addEventListener('keydown', event => {
    if (event.key === '/' && document.activeElement !== search) {
        event.preventDefault();
        search.focus();
    }
});
