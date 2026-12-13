'use client';

import { useEffect, useState } from 'react';
import type { TableBlock } from '@/src/modules/generativeUi/schema';
import { cn } from '@/lib/utils';
import { BlockShell } from './block-shell';
import { ToneChip, statusTone } from './tones';

function cellText(value: string | number | null): string {
  if (value === null) return '—';
  return String(value);
}

export function DataTable({ block }: { block: TableBlock }) {
  const { title, caption, activityId, sessionId } = block.props;
  const [columns, setColumns] = useState(block.props.columns);
  const [rows, setRows] = useState(block.props.rows);
  const [page, setPage] = useState(block.props.page ?? 1);
  const [pageSize, setPageSize] = useState(block.props.pageSize ?? 25);
  const [total, setTotal] = useState(block.props.total ?? block.props.rows.length);
  const [hasMore, setHasMore] = useState(block.props.hasMore ?? false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setColumns(block.props.columns);
    setRows(block.props.rows);
    setPage(block.props.page ?? 1);
    setPageSize(block.props.pageSize ?? 25);
    setTotal(block.props.total ?? block.props.rows.length);
    setHasMore(block.props.hasMore ?? false);
  }, [block.props.activityId, block.props.page, block.props.pageSize, block.props.total, block.props.rows]);

  async function loadPage(nextPage: number) {
    if (!activityId || !sessionId || loading) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        activityId,
        sessionId,
        page: String(nextPage),
        pageSize: String(pageSize),
      });
      const response = await fetch(`/api/chat/activity-table?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'include',
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) throw new Error(body?.error?.code ?? 'page_failed');
      setColumns(body.columns);
      setRows(body.rows);
      setPage(body.page);
      setTotal(body.total);
      setHasMore(body.hasMore);
    } catch {
      setError('No se pudo cargar la página.');
    } finally {
      setLoading(false);
    }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const paginated = Boolean(activityId && sessionId && total > pageSize);

  return (
    <BlockShell title={title} sources={block.sources}>
      {rows.length === 0 ? (
        <p className="mt-2 rounded-xl border border-dashed border-border/60 bg-surface/20 px-3 py-3 text-[11px] text-muted-foreground">
          Sin filas para mostrar.
        </p>
      ) : (
        <div className="mt-2 overflow-x-auto rounded-xl border border-border/60">
          <table className="w-full border-collapse text-[11px]">
            <thead className="bg-surface/40">
              <tr>
                {columns.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    className={cn(
                      'whitespace-nowrap px-2 py-1.5 font-heading text-[9px] font-normal uppercase tracking-wide text-muted-foreground',
                      column.align === 'right' && 'text-right',
                      column.align === 'center' && 'text-center',
                      (!column.align || column.align === 'left') && 'text-left'
                    )}
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-t border-border/40 align-top">
                  {columns.map((column) => {
                    const value = row[column.key] ?? null;
                    const isStatus = column.format === 'status' && value !== null;
                    return (
                      <td
                        key={column.key}
                        className={cn(
                          'px-2 py-1.5 text-foreground/90',
                          column.align === 'right' && 'text-right tabular-nums',
                          column.align === 'center' && 'text-center',
                          column.format === 'number' && 'text-right tabular-nums'
                        )}
                      >
                        {isStatus ? <ToneChip tone={statusTone(cellText(value))}>{cellText(value)}</ToneChip> : cellText(value)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {paginated ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
          <span>
            Página {page} de {pages} · {total} registros
            {hasMore ? ' · hay más' : ''}
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => void loadPage(page - 1)}
              disabled={page <= 1 || loading}
              className="rounded-full border px-2 py-0.5 hover:text-foreground disabled:opacity-40"
            >
              Anterior
            </button>
            <button
              type="button"
              onClick={() => void loadPage(page + 1)}
              disabled={!hasMore || loading}
              className="rounded-full border px-2 py-0.5 hover:text-foreground disabled:opacity-40"
            >
              Siguiente
            </button>
          </div>
        </div>
      ) : total > 0 ? (
        <p className="mt-1.5 text-[10px] text-muted-foreground">{total} registros.</p>
      ) : null}

      {error ? <p className="mt-1.5 text-[10px] text-danger">{error}</p> : null}
      {caption && <p className="mt-1.5 text-[10px] text-muted-foreground">{caption}</p>}
    </BlockShell>
  );
}
