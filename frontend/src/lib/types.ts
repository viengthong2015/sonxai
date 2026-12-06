/** A language code such as "en", "lo", "th". English ("en") is the source and fallback. */
export type Lang = string;
export type Localized = Partial<Record<Lang, string>>;

export interface Language {
  code: string;
  /** Name in its own language, e.g. "ພາສາລາວ" */
  name: string;
  /** Short label for the switch, e.g. "ລາວ" */
  short: string;
  /** Shown on the public website */
  enabled: boolean;
  /** Code the auto-translate service uses, when it differs from `code` (e.g. mww -> hmn). */
  mt_code?: string;
  /** Uploaded font for this language (served from /api/public/fonts/{id}); null = default fonts. */
  font_id?: number | null;
  /** Original file name of the font, shown to staff. */
  font_name?: string;
  /** CSS @font-face format: woff2, woff, truetype or opentype. */
  font_format?: string;
}

export type BlockType =
  | 'hero'
  | 'page_header'
  | 'stats'
  | 'cards'
  | 'cta'
  | 'rich_text'
  | 'image_text'
  | 'partners'
  | 'enrollment_form'
  | 'activities';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BlockData = Record<string, any>;

export interface SiteSettings {
  languages: Language[];
  ui_strings: Record<string, Record<string, string>>;
  site_name: Localized;
  site_tagline: Localized;
  logo_icon: string;
  logo_image_url: string;
  footer_name: Localized;
  footer_text: Localized;
  contact_email: string;
  contact_phone: string;
  contact_address: Localized;
  facebook_url: string;
  youtube_url: string;
  show_dashboard_button: boolean;
  dashboard_label: Localized;
  apply_title: Localized;
  apply_subtitle: Localized;
  grades: { label: Localized }[];
  meta_description: Localized;
  [key: string]: unknown;
}

export interface NavItem {
  slug: string;
  label: Localized;
  menu_type: 'page' | 'link';
  url: string | null;
  open_in_new_tab: boolean;
  is_home: boolean;
}

export interface SiteData {
  settings: SiteSettings;
  nav: NavItem[];
  home_slug: string | null;
  published_at: string | null;
}

export interface PageBlock {
  id: number;
  block_type: BlockType;
  data: BlockData;
}

export interface PageData {
  slug: string;
  label: Localized;
  meta_description: Localized;
  is_home: boolean;
  blocks: PageBlock[];
}

/* ---------------------------------------------------------------- admin */
export interface RoleRef {
  id: number;
  name: string;
  /** The built-in Administrator role: full access, cannot be changed. */
  is_system: boolean;
}

export interface User {
  id: number;
  username: string;
  full_name: string;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  role: RoleRef | null;
  /** The admin panel language the user chose (null: not chosen). */
  language: string | null;
  /** From GET /auth/me: what the admin screens may show ("*" = everything). */
  permissions?: string[];
}

export interface Role extends RoleRef {
  description: string;
  /** Permission codes such as "pages.edit"; ["*"] for the Administrator role. */
  permissions: string[];
  user_count: number;
}

/** One admin menu and the actions a role can be allowed there (GET /admin/permissions). */
export interface PermissionArea {
  key: string;
  label: string;
  actions: { action: string; code: string }[];
}

export interface Menu {
  id: number;
  slug: string;
  label: Localized;
  menu_type: 'page' | 'link';
  url: string | null;
  open_in_new_tab: boolean;
  is_home: boolean;
  is_visible: boolean;
  show_in_nav: boolean;
  sort_order: number;
  meta_description: Localized;
  block_count: number;
  updated_at: string;
}

export type MenuInput = Omit<Menu, 'id' | 'sort_order' | 'block_count' | 'updated_at'>;

export interface Block {
  id: number;
  menu_id: number;
  block_type: BlockType;
  data: BlockData;
  is_visible: boolean;
  sort_order: number;
  updated_at: string;
}

export interface PublishStatus {
  has_changes: boolean;
  never_published: boolean;
  added: string[];
  removed: string[];
  modified: string[];
  settings_changed: boolean;
  order_changed: boolean;
  last_published_at: string | null;
  last_published_by: string | null;
  last_publication_id: number | null;
}

export interface Publication {
  id: number;
  note: string;
  published_at: string;
  published_by: string | null;
  page_count: number;
  is_live: boolean;
}

export type ApplicationStatus = 'new' | 'contacted' | 'enrolled' | 'archived';

export interface Application {
  id: number;
  parent_name: string;
  phone: string;
  child_name: string;
  grade: string;
  message: string;
  status: ApplicationStatus;
  admin_notes: string;
  created_at: string;
  updated_at: string;
}

export interface MediaItem {
  id: number;
  url: string;
  original_name: string;
  content_type: string;
  size: number;
  created_at: string;
}

export interface TranslationItem {
  kind: 'menu' | 'settings';
  id: number | null;
  menu_type: 'page' | 'link' | null;
  title: string;
  total: number;
  filled: Record<string, number>;
}

export interface TranslationProgress {
  languages: string[];
  totals: { total: number; filled: Record<string, number> };
  items: TranslationItem[];
}

export interface DashboardData {
  menus: number;
  pages: number;
  blocks: number;
  /** null: the user's role does not include Applications. */
  applications_new: number | null;
  applications_total: number | null;
  has_changes: boolean;
  last_published_at: string | null;
  recent_applications: Application[];
}

/* ---------------------------------------------------------------- activities */
export type ActivityLayout = 'gallery' | 'story' | 'highlight' | 'slideshow';

export interface ActivityCategory {
  id: number;
  name: Localized;
  color: string;
  icon: string;
  sort_order: number;
}

export interface StoredImageRef {
  id: number;
  width: number;
  height: number;
}

export interface ActivityItem {
  id: number;
  kind: 'photo' | 'video';
  sort_order: number;
  caption: Localized;
  alt: Localized;
  image: StoredImageRef | null;
  video: { provider: 'youtube' | 'facebook'; ref: string; thumb_url: string | null } | null;
}

export interface AdminActivity {
  id: number;
  slug: string;
  title: Localized;
  summary: Localized;
  story_html: Localized;
  activity_date: string;
  category_id: number | null;
  layout: ActivityLayout;
  cover_item_id: number | null;
  cover_image_id: number | null;
  is_published: boolean;
  consent_confirmed: boolean;
  published_at: string | null;
  updated_at: string | null;
  photo_count: number;
  video_count: number;
  items?: ActivityItem[];
}

export interface ActivityCard {
  slug: string;
  title: Localized;
  summary: Localized;
  date: string;
  category: ActivityCategory | null;
  cover: StoredImageRef | null;
  photo_count: number;
  video_count: number;
}

export interface ActivityDetail extends ActivityCard {
  story_html: Localized;
  layout: ActivityLayout;
  items: ActivityItem[];
  newer: { slug: string; title: Localized } | null;
  older: { slug: string; title: Localized } | null;
}

export interface ActivityList {
  items: ActivityCard[];
  page: number;
  pages: number;
  total: number;
  years: number[];
  categories: ActivityCategory[];
}
