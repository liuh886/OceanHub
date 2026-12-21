-- Reserved internal intelligence layers (oc-intel-*) are delivered through the
-- existing om_layers / om_map_features tables and must never be published.
alter table public.om_layers drop constraint if exists om_layers_intel_internal_only;
alter table public.om_layers
  add constraint om_layers_intel_internal_only
  check (layer_id not like 'oc-intel-%' or visibility = 'internal');

alter table public.om_map_features drop constraint if exists om_map_features_intel_internal_only;
alter table public.om_map_features
  add constraint om_map_features_intel_internal_only
  check (layer_id not like 'oc-intel-%' or visibility = 'internal');

comment on constraint om_layers_intel_internal_only on public.om_layers is
  'Reserved oc-intel-* layers are internal-only; public/partner visibility is rejected.';
comment on constraint om_map_features_intel_internal_only on public.om_map_features is
  'Reserved oc-intel-* features are internal-only; public/partner visibility is rejected.';
