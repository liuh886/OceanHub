// Build provenance lets deployment verification distinguish the newly validated
// artifact from an older page still served during Pages propagation.
export function GET() {
  return new Response(JSON.stringify({
    application: 'OceanHub',
    revision: process.env.GITHUB_SHA || 'local',
    release: 'accounts-data-v1'
  }), { headers: { 'Content-Type': 'application/json' } });
}
