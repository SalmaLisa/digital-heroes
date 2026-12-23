-- ============================================================================
-- Digital Heroes — Phase 3, Script 3 of 3: 03_seed.sql
-- Purpose: Seed the 6 parameter-driven product divisions and their default
--          volume discount tiers into `products` and `pricing_rules`.
--
-- Safety: Completely idempotent (uses ON CONFLICT ... DO UPDATE).
--         Re-running this script updates specs cleanly with zero duplicates.
--
-- Pricing assumption (INR, ex-GST; 18% GST applied in pricing engine):
--   Formula preview: (setup_fee / qty) + (base_price + area_cm2 * price_per_sq_cm) * material_multiplier
--   Then apply best matching volume discount from `pricing_rules`.
--
-- Run order: 1st -> 01_migration.sql
--            2nd -> 02_rls_and_storage.sql
--            3rd -> 03_seed.sql
-- ============================================================================

INSERT INTO public.products (
  slug,
  name,
  category,
  division_code,
  tagline,
  description,
  base_price,
  price_per_sq_cm,
  setup_fee,
  default_width_mm,
  default_height_mm,
  min_width_mm,
  max_width_mm,
  min_height_mm,
  max_height_mm,
  default_bleed_mm,
  default_dpi,
  turnaround,
  materials,
  orientations,
  print_area_config,
  highlights,
  is_active
)
VALUES
  (
    'labels-stickers',
    'Labels & Stickers',
    'Labels & Stickers',
    'DIV-01',
    'Die-cut vinyl, waterproof rolls, and product branding labels.',
    'Weather-resistant custom stickers and roll labels engineered for packaging, bottles, equipment, and retail branding. Configure exact millimetre dimensions, finish, and roll or sheet delivery.',
    2.50,
    0.0650,
    180.00,
    80, 50,
    20, 300,
    20, 300,
    3, 300,
    '2–3 business days',
    '[{"name":"Matte Vinyl","multiplier":1.0},{"name":"Gloss Vinyl","multiplier":1.05},{"name":"Clear Film","multiplier":1.2},{"name":"Kraft Paper","multiplier":0.95}]'::jsonb,
    '["Landscape","Portrait","Square"]'::jsonb,
    '{"safe_margin_mm":4,"min_font_pt":6,"max_font_pt":72,"shrink_to_fit":true,"tracking_min":-0.04}'::jsonb,
    '["UV & water resistant","Custom die-cut shapes","300 DPI print-ready"]'::jsonb,
    true
  ),
  (
    'race-event-numbers',
    'Race & Event Numbers',
    'Race & Event Numbers',
    'DIV-02',
    'Tear-proof Tyvek bibs with automated CSV variable numbering.',
    'Built for marathons, trail runs, cycling events, and motorsports. Upload a CSV participant list and our print engine generates one print-ready numbered bib per row automatically.',
    6.00,
    0.0450,
    250.00,
    210, 150,
    120, 297,
    100, 210,
    3, 300,
    '2–4 business days',
    '[{"name":"Tear-proof Tyvek","multiplier":1.0},{"name":"Synthetic Paper","multiplier":0.9},{"name":"Waterproof PVC","multiplier":1.25}]'::jsonb,
    '["Landscape","Portrait"]'::jsonb,
    '{"safe_margin_mm":8,"min_font_pt":10,"max_font_pt":180,"shrink_to_fit":true,"tracking_min":-0.05,"csv_supported":true}'::jsonb,
    '["CSV variable-data merge","Auto shrink-to-fit text","Optional safety pin holes"]'::jsonb,
    true
  ),
  (
    'mtb-boards',
    'MTB Boards',
    'MTB Boards',
    'DIV-03',
    'Rigid handlebar number plates built for mud, rain, and speed.',
    'Impact-resistant mountain bike and BMX race plates printed directly onto lightweight rigid stock. Pre-drilled zip-tie slots and high-contrast variable rider numbers.',
    14.00,
    0.0750,
    300.00,
    220, 190,
    150, 280,
    140, 240,
    4, 300,
    '3–4 business days',
    '[{"name":"3mm Corflute","multiplier":1.0},{"name":"High-Impact Polypropylene","multiplier":1.25},{"name":"Brushed Alu-Panel","multiplier":1.9}]'::jsonb,
    '["Landscape","Portrait"]'::jsonb,
    '{"safe_margin_mm":10,"min_font_pt":12,"max_font_pt":160,"shrink_to_fit":true,"tracking_min":-0.05,"csv_supported":true}'::jsonb,
    '["Mud & wash-down proof","Zip-tie mounting holes","Sequential numbering"]'::jsonb,
    true
  ),
  (
    'stamps',
    'Stamps',
    'Stamps',
    'DIV-04',
    'Precision self-inking and wood-mount rubber stamps.',
    'Crisp laser-engraved rubber dies for business branding, packaging bags, address marking, and official office authorization. Clean impressions down to fine serif typography.',
    220.00,
    3.5000,
    0.00,
    60, 30,
    15, 150,
    15, 100,
    2, 600,
    '1–2 business days',
    '[{"name":"Self-Inking Polymer","multiplier":1.0},{"name":"Hardwood Block","multiplier":0.85},{"name":"Heavy-Duty Steel Frame","multiplier":1.65}]'::jsonb,
    '["Landscape","Portrait","Square"]'::jsonb,
    '{"safe_margin_mm":3,"min_font_pt":6,"max_font_pt":64,"shrink_to_fit":true,"tracking_min":-0.03}'::jsonb,
    '["600 DPI laser-engraved","Crisp ink transfer","Replaceable ink pads"]'::jsonb,
    true
  ),
  (
    'trophies',
    'Trophies',
    'Trophies',
    'DIV-05',
    'Custom engraved acrylic, timber, and brushed-metal awards.',
    'Modern industrial awards designed for races, corporate milestones, and tournaments. Pair crisp UV color printing with laser engraving and custom recipient plates.',
    320.00,
    0.6500,
    0.00,
    140, 220,
    80, 250,
    100, 350,
    3, 300,
    '4–6 business days',
    '[{"name":"10mm Clear Acrylic","multiplier":1.0},{"name":"Smoked Acrylic","multiplier":1.15},{"name":"Walnut & Brass","multiplier":1.45},{"name":"Brushed Aluminium","multiplier":1.55}]'::jsonb,
    '["Portrait","Landscape"]'::jsonb,
    '{"safe_margin_mm":10,"min_font_pt":8,"max_font_pt":72,"shrink_to_fit":true,"tracking_min":-0.03,"csv_supported":true}'::jsonb,
    '["UV print + engraving","Custom winner names","Weighted display base"]'::jsonb,
    true
  ),
  (
    'laser-cut-work',
    'Laser-Cut Work',
    'Laser-Cut Work',
    'DIV-06',
    'Bespoke signage, stencils, tags, and architectural cut panels.',
    'Precision CO₂ laser cutting and engraving on acrylic, birch plywood, MDF, and anodized tags. Ideal for studio signage, event displays, custom coasters, and packaging inserts.',
    45.00,
    0.3500,
    200.00,
    200, 120,
    30, 600,
    30, 450,
    2, 300,
    '3–5 business days',
    '[{"name":"Birch Plywood (4mm)","multiplier":1.0},{"name":"Matte Black Acrylic (3mm)","multiplier":1.2},{"name":"Frosted Acrylic","multiplier":1.35},{"name":"MDF (6mm)","multiplier":0.85}]'::jsonb,
    '["Landscape","Portrait","Square"]'::jsonb,
    '{"safe_margin_mm":6,"min_font_pt":8,"max_font_pt":120,"shrink_to_fit":true,"tracking_min":-0.04}'::jsonb,
    '["±0.1 mm cut tolerance","Clean flame-polished edges","Engraving + through-cut"]'::jsonb,
    true
  )
ON CONFLICT (slug) DO UPDATE SET
  name              = EXCLUDED.name,
  category          = EXCLUDED.category,
  division_code     = EXCLUDED.division_code,
  tagline           = EXCLUDED.tagline,
  description       = EXCLUDED.description,
  base_price        = EXCLUDED.base_price,
  price_per_sq_cm   = EXCLUDED.price_per_sq_cm,
  setup_fee         = EXCLUDED.setup_fee,
  default_width_mm  = EXCLUDED.default_width_mm,
  default_height_mm = EXCLUDED.default_height_mm,
  min_width_mm      = EXCLUDED.min_width_mm,
  max_width_mm      = EXCLUDED.max_width_mm,
  min_height_mm     = EXCLUDED.min_height_mm,
  max_height_mm     = EXCLUDED.max_height_mm,
  default_bleed_mm  = EXCLUDED.default_bleed_mm,
  default_dpi       = EXCLUDED.default_dpi,
  turnaround        = EXCLUDED.turnaround,
  materials         = EXCLUDED.materials,
  orientations      = EXCLUDED.orientations,
  print_area_config = EXCLUDED.print_area_config,
  highlights        = EXCLUDED.highlights,
  is_active         = EXCLUDED.is_active;

-- ----------------------------------------------------------------------------
-- Seed default volume discount tiers into `pricing_rules` for every division
--   25+  units ->  5% off
--   50+  units -> 10% off
--   100+ units -> 15% off
--   250+ units -> 22% off
--   500+ units -> 28% off
-- ----------------------------------------------------------------------------
INSERT INTO public.pricing_rules (product_id, quantity_floor, discount_percent)
SELECT
  p.id,
  tier.quantity_floor,
  tier.discount_percent
FROM public.products p
CROSS JOIN (
  VALUES
    (25,  5.00),
    (50,  10.00),
    (100, 15.00),
    (250, 22.00),
    (500, 28.00)
) AS tier(quantity_floor, discount_percent)
WHERE p.slug IN (
  'labels-stickers',
  'race-event-numbers',
  'mtb-boards',
  'stamps',
  'trophies',
  'laser-cut-work'
)
ON CONFLICT (product_id, quantity_floor) DO UPDATE SET
  discount_percent = EXCLUDED.discount_percent;
