const path = require('path');
const pptxgen = require('pptxgenjs');
const html2pptx = require('./html2pptx.cjs');

async function build() {
  const pptx = new pptxgen();
  pptx.layout = 'LAYOUT_16x9';
  pptx.author = 'OceanHub';
  pptx.company = 'OceanHub';
  pptx.title = 'OceanHub Partner Deck';
  pptx.theme = { headFontFace: 'Arial', bodyFontFace: 'Arial', lang: 'en-US' };

  const slidesDir = path.join(__dirname, '..', 'slides');
  const slideFiles = [
    'slide1.html',
    'slide2.html',
    'slide3.html',
    'slide4.html',
    'slide5.html',
    'slide6.html',
  ];

  for (const file of slideFiles) {
    const fullPath = path.join(slidesDir, file);
    await html2pptx(fullPath, pptx);
  }

  const outFile = path.join(__dirname, '..', 'OceanHub_Partner_Deck_v1.0.pptx');
  await pptx.writeFile({ fileName: outFile });
  console.log(`Wrote: ${outFile}`);
}

build().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
