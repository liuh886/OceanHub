import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const focusAreas = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/focus-areas' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    icon: z.string().optional(),
    painPoints: z.array(z.string()).default([]),
    benefits: z.array(z.string()).default([]),
    order: z.number().default(0),
    featured: z.boolean().default(false),
  }),
});

const insights = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/insights' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    tags: z.array(z.string()).default([]),
    publishDate: z.coerce.date().default(() => new Date()),
    author: z.string().default('OceanHub Team'),
  }),
});

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const sourceSchema = z
  .object({
    name: z.string().min(1),
    url: z.string().url(),
    license: z.string().min(1),
    accessed: z.coerce.date(),
  })
  .strict();

const sharedTopicSchema = {
  slug: z.string().regex(slugPattern),
  title: z.string().min(1),
  titleZh: z.string().min(1),
  description: z.string().min(1),
  lang: z.enum(['zh-CN', 'en']),
  owner: z.string().min(1),
  reviewer: z.string().min(1),
  reviewedOn: z.coerce.date(),
  updatedOn: z.coerce.date(),
  sources: z.array(sourceSchema).min(1),
  relatedCapabilityIds: z.array(z.string().min(1)).min(1),
  relatedTopicIds: z.array(z.string().min(1)).default([]),
  relatedAtlasIds: z.array(z.string().min(1)).default([]),
  relatedCaseIds: z.array(z.string().min(1)).default([]),
  oldAnchors: z.array(z.string().min(1)).default([]),
  heroImage: z.string().min(1).optional(),
  heroAlt: z.string().min(1).optional(),
  mapSlug: z.string().min(1).optional(),
};

const observationSchema = z
  .object({
    heading: z.string().min(1),
    location: z.string().min(1),
    conclusion: z.string().min(1),
  })
  .strict();

const atlasTopics = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/atlas-topics' }),
  schema: z
    .object({
      ...sharedTopicSchema,
      question: z.string().min(1),
      observations: z.array(observationSchema).min(2).max(3),
      boundaries: z.array(z.string().min(1)).min(1),
      methodLimits: z.array(z.string().min(1)).min(1),
      sourceNote: z.string().min(1),
    })
    .strict(),
});

const capabilityTopics = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/capability-topics' }),
  schema: z
    .object({
      ...sharedTopicSchema,
      question: z.string().min(1),
      problem: z.string().min(1),
      inputs: z.array(z.string().min(1)).min(1),
      methods: z.array(z.string().min(1)).min(1),
      deliverables: z.array(z.string().min(1)).min(1),
      acceptance: z.array(z.string().min(1)).min(1),
      notApplicable: z.array(z.string().min(1)).min(1),
    })
    .strict(),
});

export const collections = {
  'focus-areas': focusAreas,
  insights,
  'atlas-topics': atlasTopics,
  'capability-topics': capabilityTopics,
};
