import { z } from "zod";

export const L0_PLURAL_DIRS = [
  "configs",
  "workspaces",
  "apps",
  "sessions",
  "notifications",
  "logs",
] as const;

export const BootstrapPointerSchema = z.object({
  data_root: z.string().min(1),
});

export const WallpaperIdSchema = z.enum([
  "00-starry-cosmos",
  "01-ceramic-flow",
  "02-mist-ridges",
  "03-squircle-prism",
  "04-coral-dunes",
  "05-aurora-silk",
]);

export const FontPresetIdSchema = z.enum([
  "modern-sans",
  "warm-rounded",
  "humanist-serif",
  "classic-xiaowei",
  "wenkai-calligraphy",
  "engineer-mono",
]);

export const UiScaleSchema = z.union([
  z.literal(90),
  z.literal(100),
  z.literal(110),
  z.literal(125),
  z.literal(150),
]);

export const PreferenceSchema = z.object({
  theme: z.enum(["light", "dark"]).default("light"),
  wallpaper_id: WallpaperIdSchema.default("00-starry-cosmos"),
  locale: z.enum(["zh-CN", "en-US"]).default("zh-CN"),
  font_preset_id: FontPresetIdSchema.default("modern-sans"),
  ui_scale: UiScaleSchema.default(100),
  volume: z.number().int().min(0).max(100).default(76),
  default_vibe_apps: z.record(z.string(), z.boolean()).default({}),
  onboarding_completed: z.boolean().default(false),
});

export const PreferencePatchSchema = PreferenceSchema.partial().strict();

export const WorkspaceEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  source: z.enum(["crabui", "mounted"]),
  locked: z.boolean().optional(),
  host_path: z.string().min(1).optional(),
});

export const WorkspacesConfigSchema = z.object({
  workspaces: z.array(WorkspaceEntrySchema).min(1),
});

export const HarnessCliMappingsSchema = z.object({
  listModels: z.string().default(""),
  selectModel: z.string().default(""),
  setReasoningEffort: z.string().default(""),
  listSessions: z.string().default(""),
  createSession: z.string().default(""),
  resumeSession: z.string().default(""),
  renameSession: z.string().default(""),
  deleteSession: z.string().default(""),
  sendFirstMessage: z.string().default(""),
  sendMessage: z.string(),
  stopExecution: z.string().default(""),
});

export const HarnessSlashCommandSchema = z.object({
  id: z.string().min(1),
  command: z.string().min(1),
  label: z.string().min(1),
  description: z.string().default(""),
});

export const HarnessModelOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  vendor: z.string().default(""),
  efforts: z.array(z.string().min(1)).optional(),
});

export const HarnessConfigItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  vendor: z.string().default(""),
  binary: z.string(),
  website: z.string().default(""),
  description: z.string().default(""),
  enabled: z.boolean().default(true),
  is_custom: z.boolean().default(false),
  models: z.array(HarnessModelOptionSchema).default([]),
  cli_mappings: HarnessCliMappingsSchema,
  slash_commands: z.array(HarnessSlashCommandSchema).default([]),
});

export const HarnessesConfigSchema = z.object({
  default_harness_id: z.string().default(""),
  items: z.array(HarnessConfigItemSchema),
});

export const DirectoryAccessSchema = z.enum(["denied", "read", "read_write"]);
export const BinaryAccessSchema = z.enum(["denied", "allowed"]);

export const AppPermissionRecordSchema = z.object({
  directories: z.record(z.string(), DirectoryAccessSchema).optional(),
  write_upgrade_denied: z.record(z.string(), z.literal(true)).optional(),
  network: BinaryAccessSchema.optional(),
  notification: BinaryAccessSchema.optional(),
});

export const PermissionsConfigSchema = z.object({
  apps: z.record(z.string(), AppPermissionRecordSchema).default({}),
});

export const DesktopGridCellSchema = z.object({
  col: z.number().int(),
  row: z.number().int(),
  pinned: z.boolean().optional(),
});

export const DesktopLayoutSchema = z.object({
  positions: z.record(z.string(), DesktopGridCellSchema).default({}),
});

export const CrablinkSchema = z.object({
  version: z.literal(1),
  kind: z.enum(["app", "workspace"]),
  target_id: z.string().min(1),
  custom_named: z.boolean().optional().default(false),
});

export const RecentConfigSchema = z.object({
  items: z
    .array(
      z.object({
        app_id: z.string().min(1),
        path: z.string().min(1),
        opened_at: z.string().min(1),
      })
    )
    .default([]),
});

export const FsVisualKindSchema = z.enum([
  "shortcut",
  "folder",
  "image",
  "video",
  "audio",
  "code",
  "doc",
  "word",
  "pdf",
  "slide",
  "sheet",
  "canvas",
  "model3d",
  "html",
]);

export const VibeTargetKindSchema = z.string().min(1);

export const ChatPathAttachmentSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["file", "folder"]),
  name: z.string().min(1),
  path: z.string().min(1),
});

export const VibeCommentItemSchema = z.object({
  id: z.string().min(1),
  kind: VibeTargetKindSchema,
  source_path: z.string().min(1).optional(),
  source_label: z.string().min(1),
  target_summary: z.string(),
  comment: z.string(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const MessageArtifactSchema = z.object({
  path: z.string().min(1),
  dir_path: z.string().min(1),
  name: z.string().min(1),
  dir_label: z.string(),
  kind: FsVisualKindSchema,
});

export const SessionMetaRecordSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  workspace_id: z.string().min(1),
  harness_id: z.string().min(1),
  external_session_id: z.string().default(""),
  created_at: z.string().min(1),
  updated_at: z.string().min(1),
});

export const SessionMessageRecordSchema = z.object({
  request_id: z.string().optional(),
  id: z.string().min(1),
  role: z.enum(["user", "agent"]),
  timestamp: z.string().min(1),
  content: z.string(),
  harness_name: z.string().optional(),
  meta_badge: z.string().optional(),
  path_attachments: z.array(ChatPathAttachmentSchema).optional(),
  vibe_comments: z.array(VibeCommentItemSchema).optional(),
  artifacts: z.array(MessageArtifactSchema).optional(),
  duration_ms: z.number().nonnegative().optional(),
  turn_id: z.string().optional(),
  aborted: z.boolean().optional(),
  failure: z.string().optional(),
  failure_code: z.enum(["harness", "launch", "native_session", "output_limit", "exit", "incomplete", "empty", "storage"]).optional(),
  model_id: z.string().optional(),
  reasoning_effort: z.string().optional(),
});

export const WindowTargetSchema = z.object({
  path: z.string().min(1).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});

export const NotificationSourceSchema = z.object({
  harness_id: z.string().min(1),
  session_id: z.string().min(1),
});

export const SystemNotificationRecordSchema = z.object({
  id: z.string().min(1),
  sender_app_id: z.string().min(1),
  source: NotificationSourceSchema.optional(),
  target_app_id: z.string().min(1).optional(),
  title: z.string().min(1),
  detail: z.string(),
  timestamp: z.string().min(1),
  read: z.boolean().default(false),
  target: WindowTargetSchema.optional(),
});

const JSON_SCHEMA_PRIMITIVE_TYPES = new Set([
  "object",
  "string",
  "number",
  "integer",
  "boolean",
  "array",
  "null",
]);

function isValidJsonSchemaNode(node: unknown, depth = 0): boolean {
  if (depth > 16 || !node || typeof node !== "object" || Array.isArray(node)) {
    return false;
  }
  const obj = node as Record<string, unknown>;
  if ("type" in obj) {
    const t = obj.type;
    if (typeof t === "string") {
      if (!JSON_SCHEMA_PRIMITIVE_TYPES.has(t)) return false;
    } else if (Array.isArray(t)) {
      if (
        t.length === 0 ||
        !t.every(
          (item) =>
            typeof item === "string" && JSON_SCHEMA_PRIMITIVE_TYPES.has(item)
        )
      ) {
        return false;
      }
    } else {
      return false;
    }
  }
  if ("required" in obj) {
    if (
      !Array.isArray(obj.required) ||
      !obj.required.every((r) => typeof r === "string" && r.length > 0)
    ) {
      return false;
    }
  }
  if ("properties" in obj) {
    if (
      !obj.properties ||
      typeof obj.properties !== "object" ||
      Array.isArray(obj.properties)
    ) {
      return false;
    }
    for (const val of Object.values(obj.properties as Record<string, unknown>)) {
      if (!isValidJsonSchemaNode(val, depth + 1)) return false;
    }
  }
  if ("items" in obj && obj.items !== undefined) {
    if (!isValidJsonSchemaNode(obj.items, depth + 1)) return false;
  }
  if ("enum" in obj) {
    if (!Array.isArray(obj.enum) || obj.enum.length === 0) return false;
  }
  return true;
}

export const AppToolInputSchema = z
  .record(z.string(), z.unknown())
  .refine(
    (val) => val.type === "object" && isValidJsonSchemaNode(val),
    "Tool input_schema must be a valid JSON Schema with type: 'object'"
  );

export const AppToolDefinitionSchema = z.object({
  name: z
    .string()
    .regex(
      /^[a-zA-Z][a-zA-Z0-9_-]*$/,
      "Tool name must start with a letter and contain only letters, digits, '_' or '-'"
    ),
  description: z.string().min(1),
  input_schema: AppToolInputSchema,
});

export const AppHelpItemSchema = z.object({
  title: z.string().min(1),
  body: z.string().min(1),
});

export const AppVibeTipsSchema = z.object({
  idle: z.string().min(1),
  active: z.string().min(1),
});

export const AppManifestSchema = z.object({
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/, "Version must strictly match MAJOR.MINOR.PATCH"),
  title: z.object({
    "zh-CN": z.string().min(1),
    "en-US": z.string().min(1),
  }),
  description: z.object({
    "zh-CN": z.string().min(1),
    "en-US": z.string().min(1),
  }),
  icons: z.object({
    light: z.string().min(1),
    dark: z.string().min(1),
  }),
  attachable: z.boolean().default(true),
  multi_window: z.boolean().default(true),
  file_extensions: z
    .array(z.string().min(1))
    .default([])
    .transform((list) =>
      Array.from(
        new Set(
          list
            .map((ext) => ext.trim().replace(/^\.+/, "").toLowerCase())
            .filter(Boolean)
        )
      )
    ),
  vibe: z
    .object({
      supported: z.boolean(),
      tips: z
        .object({
          "zh-CN": AppVibeTipsSchema.optional(),
          "en-US": AppVibeTipsSchema.optional(),
        })
        .optional(),
    })
    .optional(),
  help: z
    .object({
      "zh-CN": z.array(AppHelpItemSchema).default([]),
      "en-US": z.array(AppHelpItemSchema).default([]),
    })
    .optional(),
  tools: z.array(AppToolDefinitionSchema).optional(),
});

export const UpdateCheckCacheSchema = z.object({
  etag: z.string().optional(),
  last_checked_at_ms: z.number().nonnegative().optional(),
  backoff_until_ms: z.number().nonnegative().optional(),
  latest_version: z.string().nullable().optional(),
  release_url: z.string().nullable().optional(),
});

export type PreferenceData = z.infer<typeof PreferenceSchema>;
export type PreferencePatchData = z.infer<typeof PreferencePatchSchema>;
export type WorkspaceEntryData = z.infer<typeof WorkspaceEntrySchema>;
export type WorkspacesConfigData = z.infer<typeof WorkspacesConfigSchema>;
export type HarnessCliMappingsData = z.infer<typeof HarnessCliMappingsSchema>;
export type HarnessConfigItemData = z.infer<typeof HarnessConfigItemSchema>;
export type HarnessesConfigData = z.infer<typeof HarnessesConfigSchema>;
export type DesktopGridCellData = z.infer<typeof DesktopGridCellSchema>;
export type DesktopLayoutData = z.infer<typeof DesktopLayoutSchema>;
export type CrablinkSchemaData = z.infer<typeof CrablinkSchema>;
export type PermissionsConfigData = z.infer<typeof PermissionsConfigSchema>;
export type SessionMetaRecordData = z.infer<typeof SessionMetaRecordSchema>;
export type SessionMessageRecordData = z.infer<
  typeof SessionMessageRecordSchema
>;
export type SystemNotificationRecordData = z.infer<
  typeof SystemNotificationRecordSchema
>;
export type AppToolDefinitionData = z.infer<typeof AppToolDefinitionSchema>;
export type AppManifestData = z.infer<typeof AppManifestSchema>;
export type RecentConfigData = z.infer<typeof RecentConfigSchema>;
export type UpdateCheckCacheData = z.infer<typeof UpdateCheckCacheSchema>;
