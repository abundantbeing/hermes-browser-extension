const SAMPLE = [
  '......ll....',
  '...ll.l.....',
  '....lo......',
  '..oooooooo..',
  '.obbbbbbbbo.',
  '.obebbbbebo.',
  '.obebbbbebo.',
  '.obbbyybbbo.',
  '.obbyyyybbo.',
  '.oddddddddo.',
  '..oooooooo..',
  '...oo..oo...',
];
const PARTS = Object.freeze({ o: 'outline', b: 'body', d: 'shade', y: 'belly', l: 'leaf', e: 'eye' });

function samplePaths() {
  const paths = new Map();
  SAMPLE.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      const part = PARTS[row[x]];
      if (!part) continue;
      let width = 1;
      while (row[x + width] === row[x]) width += 1;
      paths.set(part, `${paths.get(part) || ''}M${x} ${y}h${width}v1h-${width}z`);
      x += width - 1;
    }
  });
  return [...paths].map(([part, d]) => `<path class="pet-sample-${part}" d="${d}"/>`).join('');
}

const SAMPLE_SVG = `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">${samplePaths()}</svg>`;

export function petMotionPreview(doc, value) {
  const preview = doc.createElement('span');
  preview.className = 'density-preview pet-motion-preview';
  preview.dataset.motion = value;
  preview.setAttribute('aria-hidden', 'true');
  preview.innerHTML = value === 'moving' ? SAMPLE_SVG.repeat(3) : SAMPLE_SVG;
  return preview;
}
