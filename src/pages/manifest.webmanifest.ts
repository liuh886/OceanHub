const rawBase = import.meta.env.BASE_URL || '/';
const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
const url = (path = '') => `${base}${path.replace(/^\/+/, '')}`;

export function GET() {
  const manifest = {
    id: base,
    name: 'OceanHub | Marine Intelligence',
    short_name: 'OceanHub',
    description:
      'A shared platform for offshore energy, marine monitoring and decision-ready technical intelligence.',
    start_url: base,
    scope: base,
    display: 'standalone',
    orientation: 'any',
    background_color: '#060B14',
    theme_color: '#060B14',
    dir: 'ltr',
    lang: 'en',
    categories: ['business', 'productivity', 'energy'],
    icons: [
      {
        src: url('icon-192.png'),
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any'
      },
      {
        src: url('icon-512.png'),
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any'
      },
      {
        src: url('icon-512-maskable.png'),
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable'
      }
    ],
    shortcuts: [
      {
        name: 'Offline Briefcase',
        short_name: 'Briefcase',
        description: 'Open marine intelligence deliberately saved on this device.',
        url: url('briefcase/'),
        icons: [{ src: url('icon-192.png'), sizes: '192x192', type: 'image/png' }]
      },
      {
        name: 'Focus Areas',
        short_name: 'Focus Areas',
        description: 'Explore OceanHub offshore focus areas.',
        url: `${base}#focus-areas`,
        icons: [{ src: url('icon-192.png'), sizes: '192x192', type: 'image/png' }]
      },
      {
        name: 'Marine Intelligence',
        short_name: 'Insights',
        description: 'Read technical and strategic OceanHub insights.',
        url: url('insights/'),
        icons: [{ src: url('icon-192.png'), sizes: '192x192', type: 'image/png' }]
      },
      {
        name: 'Platform Mission',
        short_name: 'About',
        description: 'Understand the OceanHub collaboration model.',
        url: url('about/'),
        icons: [{ src: url('icon-192.png'), sizes: '192x192', type: 'image/png' }]
      }
    ]
  };

  return new Response(`${JSON.stringify(manifest, null, 2)}\n`, {
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8'
    }
  });
}
