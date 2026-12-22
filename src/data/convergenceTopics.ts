export interface ConvergenceCapabilityTopic {
  id: string;
  title: string;
  titleZh: string;
  question: string;
  /** Existing canonical capability IDs from src/data/capabilities.ts. */
  capabilityIds: string[];
}

/**
 * Core capability entry topics for the capabilities index.
 * Each topic only groups existing canonical capability IDs; counts and labels
 * are resolved from capabilities, reference cases and proposed JIPs at build time.
 */
export const convergenceCapabilityTopics: ConvergenceCapabilityTopic[] = [
  {
    id: 'transition-zone-survey',
    title: 'Transition-zone and shallow-water survey',
    titleZh: '过渡带与浅水调查',
    question: 'How do we characterize very shallow water, seabed hazards and nearshore transition zones?',
    capabilityIds: [
      'hydrographic-survey',
      'marine-geophysics',
      'marine-geotechnics',
      'uxo-archaeology',
      'acoustic-positioning'
    ]
  },
  {
    id: 'offshore-site-investigation',
    title: 'Offshore site investigation',
    titleZh: '海上场址调查',
    question: 'What evidence is needed to characterize an offshore site for layout, foundations and cable routes?',
    capabilityIds: [
      'marine-geophysics',
      'marine-geotechnics',
      'geotechnical-laboratory-testing',
      'ground-modeling',
      'hydrographic-survey',
      'uxo-archaeology'
    ]
  },
  {
    id: 'subsurface-reservoir-evaluation',
    title: 'Subsurface reservoir and storage evaluation',
    titleZh: '地下储层与封存评价',
    question: 'How do we evaluate reservoir quality, containment and monitoring for offshore storage?',
    capabilityIds: [
      'reservoir-characterization',
      'petrophysics-well-testing',
      'marine-seismic-acquisition',
      'time-lapse-seismic',
      'passive-seismic-monitoring',
      'reservoir-geomechanics',
      'ccs-well-engineering',
      'ccs-mrv-data-assurance'
    ]
  }
];
