// Synthetic annotations, NOT file bytes or model output. A row is one version
// of an item. Expected IDs are held separately and never sent to the index.
// Freeze the retrieval rules before evaluating these additional queries.
// Do not expand the mock vocabulary to chase their scores.
const evaluation = [
  ['picture with pears in a dish', 'a bowl holding apples and pears'],
  ['flowers out behind the house', 'backyard in bloom'],
  ['personal income return 2023', 'federal filing for 2023'],
];

const groups = [
  {
    queries: ['bowl of fruit', 'fresh produce in a dish', 'apples inside a serving bowl'],
    hits: [
      'Apples and pears inside a bowl on a bench',
      'Small dish filled with apples and oranges',
      'Fruit bowl containing red apples and peaches',
      'Pears and apples in a glass dish',
      'Melon and apples served in a bowl',
      'Bowl holding grapes and apples in the kitchen',
      'Bananas with apples in a pottery bowl',
      'Blue dish of apples and plums',
      'Apples piled in a wooden bowl',
      'Citrus fruit and apples in a white dish',
      'Dish with green apples and kiwi',
    ],
    misses: [
      'Fruit beside an empty bowl', 'Fruit pattern painted on a bowl',
      'Apples behind a bowl', 'Bowl of fruit on a grocery list',
      'Clay bowl with fruit painted on it', 'Empty serving dish',
      'Basket of apples', 'Bowl of soup', 'Orange tree', 'Fruit on a plate',
      'Bowling alley', 'Recipe for a fruit salad',
      'Empty bowl below an apple tree', 'Fruit next to a cracked dish',
      'Plastic bowl in a shop', 'Orange in a basket',
      'Fruit motif painted on an empty dish', 'Carved apples on a bowl rim',
      'Fruit juice in a mug', 'Apples packed in a crate',
      'Book about fruit bowls', 'Soup beside a bowl of rice',
      'Photo of a fruit stand', 'Box of pears',
    ],
    decoys: ['bowl of fruit', 'fruit bowl', 'apples in a dish', 'fruit', 'serving bowl', 'fruit still life'],
  },
  {
    queries: ['flowers in a backyard', 'blooms behind the house', 'back garden with blossoms'],
    hits: [
      'Yellow flowers along a backyard fence',
      'Blooms in the yard behind a house',
      'Pink blossoms in a back garden',
      'Flowers around a backyard birdbath',
      'Red blooms in a fenced backyard',
      'Blossoms beside a swing in the backyard',
      'White flowers in the back garden',
      'Blooms by a backyard gate',
      'Flowers along a backyard path',
      'Purple blossoms behind the house',
      'Backyard rose flowers around a pond',
    ],
    misses: [
      'Flowers on a kitchen table facing a backyard', 'Backyard without flowers',
      'Paper flowers at an indoor backyard themed party', 'Flowers in a front yard',
      'Picture of a backyard on a vase of flowers', 'Bare backyard deck',
      'Flowers in a public park', 'Backyard lawn', 'Indoor blooms', 'Front garden',
      'Flowers indoors', 'Backyard shed',
      'Indoor flowers beside a window', 'Backyard fence visible from a kitchen',
      'Flowers outside a store', 'Illustration of a backyard on a seed packet',
      'Bare back garden in winter', 'Indoor vase of blossoms',
      'Backyard path after rain', 'Blossoms in the front yard',
      'Flowers in a meadow', 'Picture of flowers on a backyard sign',
      'Backyard swimming pool', 'Flowers on a windowsill',
    ],
    decoys: ['flowers in a backyard', 'backyard flowers', 'back garden', 'blossoms', 'blooms', 'flowers'],
  },
  {
    queries: ['my tax return from 2023', '2023 income filing', '1040 for tax year 2023'],
    hits: [
      'Income tax return', 'Federal form 1040', 'Annual tax return',
      'Individual return', 'Federal income tax form', 'Return with schedules',
      'Amended income tax return', 'Scanned federal return', 'Tax return copy',
      'Individual income form 1040', 'Personal return',
    ],
    misses: [
      'Tax return instructions', 'Blank tax return', 'Tax return draft',
      'Tax return for the previous year', 'W-2 wages', 'Estimated tax payment',
      'Tax return checklist', 'Tax return envelope', 'Extension request', 'Tax worksheet',
      'Form 1040 from the previous year', 'Draft return',
      'Prior tax return from the previous year', 'W-2 copy',
      'Instructions for form 1040', 'Tax payment worksheet',
      'Estimated tax worksheet', 'Blank 1040', 'Draft return with schedules',
      'Tax filing checklist', 'Tax return from the previous year',
      'Extension instructions', 'Tax return draft with notes', 'Blank filing worksheet',
    ],
    decoys: ['2023 tax return', '2023 income filing', '1040 tax year 2023', 'return', 'tax', '1040'],
  },
];

export function fixtures() {
  const items = [], cases = [];
  for (const [family, {queries, hits, misses, decoys}] of groups.entries()) {
    const expected = new Set();
    // Interleave identical remote IDs across providers. The last pair of
    // positives are copies. Keep separate locations; don't count passages twice.
    for (const provider of ['dropbox', 'onedrive']) {
      for (let i = 0; i < 18; i++) {
        const positive = i % 3 === 1;
        const variant = Math.floor(i / 3);
        const index = variant + (provider === 'dropbox' || (positive && variant === 5) ? 0 : 6);
        const title = positive ? hits[index] : misses[2 * index + (i % 3 === 2 ? 1 : 0)];
        const id = String(100 * (family + 1) + i);
        const doc = family === 2;
        const name = (positive ? (doc ? 'scan' : 'IMG') : decoys[variant]) + '_' + id;
        const item = {
          provider, id, version: 1, name: name + (doc ? '.pdf' : '.jpg'),
          modified: positive ? 2024 : 2023,
          sample: {comment: title, tags: [], kind: doc ? 'document' : 'photo'},
        };
        const sample = item.sample;
        if (doc) {
          // This is a synthetic form header, not a claim based on a filename.
          const supplemental = /instructions|blank|draft|w-2|estimated|checklist|envelope|extension|worksheet/i;
          sample.kind = supplemental.test(title) ? 'other form' : 'return';
          sample.year = title.includes('previous') ? 2022 : 2023;
          sample.page = 1;
          sample.tags = ['tax', 'form'];
        } else {
          // The same tag rules apply to both sets. Seeing the objects is
          // not sufficient to prove that the spatial relationship holds.
          const tags = [
            ['fruit', /fruit|apples|pears|grapes|oranges/i],
            ['bowl', /bowl\b|dish/i],
            ['flowers', /flowers|blossoms|blooms/i],
            ['backyard', /backyard|back garden|behind (a|the) house/i],
          ];
          sample.tags = tags.filter(([, pattern]) => pattern.test(title)).map(([tag]) => tag);
        }
        if (positive) expected.add(key(item));
        items.push(item);
      }
    }
    cases.push({queries, expected, evaluation: evaluation[family]});
  }
  return {items, cases};
}

export const key = item => item.provider + ':' + item.id;
