/**
 * Resuelve una referencia `activity_table` contra un resultado ya almacenado.
 * El servidor valida organización/sesión, proyecta las filas y entrega solo la
 * página solicitada; el modelo nunca reproduce las filas.
 */
import { getHarnessActivityResult } from './swarmyServer.ts';
import {
  tableBlockSchema,
  type ActivityTableBlock,
  type TableBlock,
} from '../modules/generativeUi/schema.ts';
// @ts-expect-error - módulo JS compartido con el worker
import { projectExtensionResult } from '../../script/extension-result-projections.mjs';

export const ACTIVITY_TABLE_DEFAULT_PAGE_SIZE = 25;
export const ACTIVITY_TABLE_MAX_PAGE_SIZE = 50;

type Cell = string | number | null;

export type ActivityTablePage = {
  columns: TableBlock['props']['columns'];
  rows: Array<Record<string, Cell>>;
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

function githubColumns(): TableBlock['props']['columns'] {
  return [
    { key: 'full_name', label: 'Repositorio' },
    { key: 'organization', label: 'Organización' },
    { key: 'visibility', label: 'Visibilidad' },
    { key: 'updated_at', label: 'Actualizado' },
    { key: 'url', label: 'URL' },
  ];
}

function columnsFor(kind: string, items: Array<Record<string, unknown>>): TableBlock['props']['columns'] {
  if (kind === 'github_repositories') return githubColumns();
  if (kind === 'github_issues') {
    return [
      { key: 'number', label: '#' },
      { key: 'title', label: 'Título' },
      { key: 'state', label: 'Estado' },
      { key: 'user', label: 'Usuario' },
      { key: 'updated_at', label: 'Actualizado' },
      { key: 'url', label: 'URL' },
    ];
  }
  const first = items[0] ?? {};
  return Object.keys(first)
    .slice(0, 6)
    .map((key) => ({ key, label: key.replace(/_/g, ' ') }));
}

function asCell(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'boolean') return value as number;
  return String(value).slice(0, 400);
}

function project(activity: any) {
  const result = activity?.result;
  if (!result) return null;
  return projectExtensionResult({
    toolId: activity?.summary?.toolId ?? result?.summary?.toolId,
    text: result?.text,
    structured: result?.structured,
    args: {},
  });
}

async function loadActivity(activityId: string, organizationId: string, sessionId: string) {
  const activity = await getHarnessActivityResult({ activityId });
  if (!activity) return null;
  if (String(activity.organizationId ?? '') !== organizationId) return null;
  if (String(activity.sessionId ?? '') !== sessionId) return null;
  return activity;
}

export async function resolveActivityTablePage(input: {
  activityId: string;
  organizationId: string;
  sessionId: string;
  page: number;
  pageSize: number;
}): Promise<ActivityTablePage | null> {
  const activity = await loadActivity(input.activityId, input.organizationId, input.sessionId);
  if (!activity) return null;
  const projection = project(activity);
  const items = Array.isArray(projection?.items) ? projection.items : [];
  if (!items.length) return null;

  const pageSize = Math.min(ACTIVITY_TABLE_MAX_PAGE_SIZE, Math.max(1, Math.trunc(input.pageSize)));
  const total = items.length;
  const page = Math.min(Math.max(1, Math.trunc(input.page)), Math.max(1, Math.ceil(total / pageSize)));
  const start = (page - 1) * pageSize;
  const slice = items.slice(start, start + pageSize);
  const columns = columnsFor(projection.kind, items as Array<Record<string, unknown>>);
  const rows = slice.map((row: Record<string, unknown>) =>
    Object.fromEntries(columns.map((column) => [column.key, asCell(row[column.key])])),
  );
  return { columns, rows, total, page, pageSize, hasMore: start + rows.length < total };
}

/** Convierte la referencia del modelo en un bloque `table` con la primera página. */
export async function buildActivityTableBlock(input: {
  block: ActivityTableBlock;
  organizationId: string;
  sessionId: string;
}): Promise<TableBlock | null> {
  const page = await resolveActivityTablePage({
    activityId: input.block.props.activityId,
    organizationId: input.organizationId,
    sessionId: input.sessionId,
    page: 1,
    pageSize: input.block.props.pageSize ?? ACTIVITY_TABLE_DEFAULT_PAGE_SIZE,
  });
  if (!page) return null;
  const parsed = tableBlockSchema.safeParse({
    id: input.block.id,
    ...(input.block.sources ? { sources: input.block.sources } : {}),
    type: 'table',
    props: {
      ...(input.block.props.title ? { title: input.block.props.title } : {}),
      ...(input.block.props.caption ? { caption: input.block.props.caption } : {}),
      columns: page.columns,
      rows: page.rows,
      activityId: input.block.props.activityId,
      sessionId: input.sessionId,
      page: page.page,
      pageSize: page.pageSize,
      total: page.total,
      hasMore: page.hasMore,
    },
  });
  return parsed.success ? parsed.data : null;
}
