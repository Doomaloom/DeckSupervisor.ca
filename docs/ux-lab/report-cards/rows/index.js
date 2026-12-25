import plain from '../variants/plain.js';

// Keep the card and data identical. Only the level rows change between tabs.
const treatments = [
    ['dots', 'Dots'],
    ['bands', 'Bands'],
    ['lines', 'Lines'],
    ['near', 'Close'],
    ['first', 'Qty first'],
    ['plain', 'Plain'],
];

export default treatments.map(([slug, label]) => [slug, label, null, plain]);
