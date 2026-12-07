// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: EVALUACIONES MT / FN REMOTAS DEL PORTAL DOCENTE (FASE P1.4C / P1.4C.1)
// ============================================================================
// - Conserva íntegramente el esquema oficial CELEX_EVAL_2026_V1 v1.0.0:
//     * MT (5 criterios, 100 pts): 40 / 20 / 20 / 10 / 10
//     * FN (6 criterios, 100 pts): 40 / 10 / 10 / 10 / 10 / 20
// - CF = (MT + FN) / 2 sin redondeo aprobatorio; mínima aprobatoria = 80.
// - Vacío (NULL) = pendiente; 0 = calificación válida; máx. 2 decimales.
// - Publicación independiente MT y FN con bloqueo irreversible y ConfirmModal.
// - OBS-AC-002: Columna Alumno fija >= 240px, encabezados y campos numéricos legibles,
//               diferenciación visual clara de Pendiente, Borrador, Publicado y Bloqueado.
// - OBS-AC-003: Columna de acciones fija a la derecha en escritorio + pie de acciones
//               en tarjetas < 1024px (sin publicación masiva).
// - OBS-AC-004: Adaptación móvil y tablet completa (claro / oscuro / teclado).
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, CheckCircle2, Lock, RefreshCw, Save } from 'lucide-react';
import type { AuthSession } from '../../../types';
import type { RemoteCourseRecord } from '../../../layer3_data/remoteAcademicRepository';
import type { RemoteTeacherEvaluationRecord } from '../../../layer3_data/remoteAcademicTrackingRepository';
import {
  CELEX_DEFAULT_EVALUATION_SCHEMA,
  evaluateFnCriteria,
  evaluateMtCriteria,
  formatExactScore,
} from '../../../layer2_business/gradeService';
import { parseScoreInput, type EvaluationBlock } from '../../../layer2_business/teacherPortalRules';
import {
  remoteAcademicTrackingService,
} from '../../../layer2_business/remoteAcademicTrackingService';
import { getMexicoCityDateKey } from '../../../utils/dateFormatter';
import {
  ConfirmModal,
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatCard,
  StatusBadge,
} from './teacherUi';

const BILINGUAL_CRITERION_LABELS: Record<string, string> = {
  mt_uso_idioma: 'Use of Language / Uso del idioma',
  mt_recepcion_auditiva: 'Listening / Recepción auditiva',
  mt_recepcion_escrita: 'Reading / Recepción escrita',
  mt_ti_actividades: 'Integrative / TI',
  mt_writing: 'Writing / Producción escrita',
  fn_uso_idioma: 'Uso del idioma',
  fn_recepcion_auditiva: 'Recepción auditiva',
  fn_proyecto_lectura: 'Proyecto de lectura',
  fn_ti_escrita: 'TI escrita',
  fn_ti_oral: 'TI oral',
  fn_ti_etapas_restantes: 'TI etapas restantes',
};

export interface RemoteTeacherEvaluationsViewProps {
  session: AuthSession;
  groups: RemoteCourseRecord[];
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
  /** Solo para pruebas visuales aisladas con datos simulados sin llamadas remotas. */
  initialRowsOverride?: RemoteTeacherEvaluationRecord[];
}

function toIsoDateOrNull(raw?: string): string | null {
  if (!raw || !raw.trim()) return null;
  return getMexicoCityDateKey(raw.trim());
}

export const RemoteTeacherEvaluationsView: React.FC<RemoteTeacherEvaluationsViewProps> = ({
  session,
  groups,
  selectedGroupId,
  onSelectGroup,
  initialRowsOverride,
}) => {
  const schema = CELEX_DEFAULT_EVALUATION_SCHEMA;
  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || groups[0] || null,
    [groups, selectedGroupId]
  );

  const todayKey = useMemo(() => getMexicoCityDateKey(new Date().toISOString()) || '', []);
  const courseStartKey = useMemo(
    () => toIsoDateOrNull(activeGroup?.fechaInicio),
    [activeGroup?.fechaInicio]
  );
  const courseEndKey = useMemo(
    () => toIsoDateOrNull(activeGroup?.fechaFin),
    [activeGroup?.fechaFin]
  );
  const isFutureGroup = Boolean(courseStartKey && todayKey < courseStartKey);
  const isInactiveGroup = Boolean(activeGroup && !activeGroup.activa);
  const hasInvalidDates = Boolean(
    activeGroup && (!courseStartKey || !courseEndKey || courseEndKey < courseStartKey)
  );

  const [block, setBlock] = useState<EvaluationBlock>('MT');
  const [rows, setRows] = useState<RemoteTeacherEvaluationRecord[]>(initialRowsOverride ?? []);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rawInputs, setRawInputs] = useState<Record<string, Record<string, string>>>({});
  const [obsInputs, setObsInputs] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [confirmPublish, setConfirmPublish] = useState<{
    enrollmentId: string;
    studentName: string;
    block: EvaluationBlock;
    previewTotal: number;
  } | null>(null);

  const requestSeqRef = useRef(0);
  const criteriaConfigs = block === 'MT' ? schema.mtCriteria : schema.fnCriteria;

  const loadEvaluations = useCallback(async () => {
    if (initialRowsOverride !== undefined) return;
    if (!activeGroup) {
      setRows([]);
      return;
    }
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadError(null);
    const res = await remoteAcademicTrackingService.loadTeacherCourseEvaluations(
      session,
      activeGroup.id
    );
    if (seq !== requestSeqRef.current) return;
    if (!res.ok) {
      setLoadError(res.error);
      setRows([]);
      setLoading(false);
      return;
    }
    setRows(res.data);
    setLoading(false);
  }, [activeGroup, initialRowsOverride, session]);

  useEffect(() => {
    void loadEvaluations();
  }, [loadEvaluations]);

  // Hidratar inputs locales exclusivamente desde la respuesta del servidor (nunca localStorage)
  useEffect(() => {
    const nextRaw: Record<string, Record<string, string>> = {};
    const nextObs: Record<string, string> = {};
    for (const r of rows) {
      const source = block === 'MT' ? r.mtCriteria : r.fnCriteria;
      const cellMap: Record<string, string> = {};
      for (const c of criteriaConfigs) {
        const v = source?.[c.key];
        cellMap[c.key] = v === null || v === undefined ? '' : String(v);
      }
      nextRaw[r.enrollmentId] = cellMap;
      nextObs[r.enrollmentId] =
        block === 'MT' ? (r.mtObservaciones || '') : (r.fnObservaciones || '');
    }
    setRawInputs(nextRaw);
    setObsInputs(nextObs);
  }, [rows, block, criteriaConfigs]);

  const parseRow = useCallback(
    (enrollmentId: string) => {
      const map = rawInputs[enrollmentId] || {};
      const numericValues: Record<string, number | null> = {};
      const fieldErrors: Record<string, string> = {};
      let hasInvalid = false;
      let hasPending = false;
      let capturedCount = 0;

      for (const c of criteriaConfigs) {
        const parsed = parseScoreInput(map[c.key] ?? '', c.maxPoints);
        if (parsed.status === 'INVALID') {
          hasInvalid = true;
          fieldErrors[c.key] = parsed.error;
          numericValues[c.key] = null;
        } else if (parsed.status === 'PENDING') {
          hasPending = true;
          numericValues[c.key] = null;
        } else {
          capturedCount += 1;
          numericValues[c.key] = parsed.score;
        }
      }

      const preview =
        block === 'MT'
          ? evaluateMtCriteria(numericValues, schema)
          : evaluateFnCriteria(numericValues, schema);

      return {
        numericValues,
        fieldErrors,
        hasInvalid,
        hasPending,
        capturedCount,
        previewTotal: hasInvalid || hasPending ? null : preview.total,
      };
    },
    [rawInputs, criteriaConfigs, block, schema]
  );

  const kpis = useMemo(() => {
    let pending = 0;
    let partial = 0;
    let complete = 0;
    let drafts = 0;
    for (const r of rows) {
      if (r.mtPublicada && r.fnPublicada) {
        complete += 1;
      } else if (r.mtPublicada || r.fnPublicada) {
        partial += 1;
      } else {
        const hasMtDraft =
          !r.mtPublicada &&
          r.mtCriteria !== null &&
          Object.values(r.mtCriteria).some((v) => typeof v === 'number');
        const hasFnDraft =
          !r.fnPublicada &&
          r.fnCriteria !== null &&
          Object.values(r.fnCriteria).some((v) => typeof v === 'number');
        if (hasMtDraft || hasFnDraft) drafts += 1;
        else pending += 1;
      }
    }
    return { pending, drafts, partial, complete };
  }, [rows]);

  const groupEditable = !isFutureGroup && !isInactiveGroup && !hasInvalidDates;

  const handleSaveDraft = async (row: RemoteTeacherEvaluationRecord) => {
    if (busyKey) return;
    setNotice(null);
    const parsed = parseRow(row.enrollmentId);
    if (parsed.hasInvalid) {
      const firstErr = Object.values(parsed.fieldErrors)[0];
      setNotice({ type: 'error', text: `Corrige la captura de ${row.nombreCompleto}: ${firstErr}` });
      return;
    }

    setBusyKey(`draft:${row.enrollmentId}`);
    const res = await remoteAcademicTrackingService.saveTeacherEvaluationDraft(session, {
      enrollmentId: row.enrollmentId,
      block,
      criteria: parsed.numericValues,
      observaciones: (obsInputs[row.enrollmentId] || '').trim() || null,
      expectedVersion: row.evalVersion,
    });
    setBusyKey(null);

    if (!res.ok) {
      setNotice({ type: 'error', text: res.error });
      if (res.code === 'CONCURRENCY_CONFLICT') {
        void loadEvaluations();
      }
      return;
    }

    setNotice({
      type: 'success',
      text: res.message || `Borrador ${block} guardado para ${row.nombreCompleto}.`,
    });
    await loadEvaluations();
  };

  const handleRequestPublish = (row: RemoteTeacherEvaluationRecord) => {
    setNotice(null);
    const parsed = parseRow(row.enrollmentId);
    if (parsed.hasInvalid) {
      const firstErr = Object.values(parsed.fieldErrors)[0];
      setNotice({ type: 'error', text: `Corrige los valores de ${row.nombreCompleto}: ${firstErr}` });
      return;
    }
    if (parsed.hasPending || parsed.previewTotal === null) {
      setNotice({
        type: 'error',
        text: `Todos los criterios obligatorios de ${block} para ${row.nombreCompleto} deben capturarse antes de publicar (0 es válido; vacío es pendiente).`,
      });
      return;
    }
    setConfirmPublish({
      enrollmentId: row.enrollmentId,
      studentName: row.nombreCompleto,
      block,
      previewTotal: parsed.previewTotal,
    });
  };

  const handleConfirmPublish = async () => {
    if (!confirmPublish || busyKey) return;
    const target = confirmPublish;
    setConfirmPublish(null);

    const row = rows.find((r) => r.enrollmentId === target.enrollmentId);
    if (!row) return;
    const parsed = parseRow(row.enrollmentId);
    if (parsed.hasInvalid || parsed.hasPending) {
      setNotice({
        type: 'error',
        text: 'No se puede publicar: revisa que todos los criterios estén completos y dentro de rango.',
      });
      return;
    }

    setBusyKey(`pub:${row.enrollmentId}`);
    const res = await remoteAcademicTrackingService.publishTeacherEvaluation(session, {
      enrollmentId: row.enrollmentId,
      block: target.block,
      criteria: parsed.numericValues,
      observaciones: (obsInputs[row.enrollmentId] || '').trim() || null,
      expectedVersion: row.evalVersion,
    });
    setBusyKey(null);

    if (!res.ok) {
      setNotice({ type: 'error', text: res.error });
      if (res.code === 'CONCURRENCY_CONFLICT') {
        void loadEvaluations();
      }
      return;
    }

    setNotice({
      type: 'success',
      text: res.message || `Evaluación ${target.block} publicada para ${target.studentName}.`,
    });
    await loadEvaluations();
  };

  const updateCriterionInput = (enrollmentId: string, criterionKey: string, val: string) => {
    setRawInputs((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...(prev[enrollmentId] || {}),
        [criterionKey]: val,
      },
    }));
  };

  if (groups.length === 0) {
    return (
      <div data-testid="remote-teacher-evaluations-empty" className="academic-view-root">
        <SectionHeader
          title="Evaluaciones MT / FN"
          subtitle={`Esquema ${schema.id} v${schema.version}`}
        />
        <EmptyState
          title="Sin grupos asignados"
          description="Cuando Coordinación te asigne grupos vigentes en Supabase, podrás capturar y publicar evaluaciones MT y FN."
        />
      </div>
    );
  }

  return (
    <div data-testid="remote-teacher-evaluations" className="academic-view-root">
      <SectionHeader
        title="Evaluaciones MT y FN"
        subtitle={`Esquema oficial ${schema.id} (v${schema.version}) · Calificación final exacta = (MT + FN) / 2 · Mínima aprobatoria: ${schema.passingScore}`}
        action={
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadEvaluations()}
            disabled={loading || Boolean(busyKey)}
          >
            <RefreshCw size={14} /> Actualizar
          </button>
        }
      />

      {notice && (
        <InlineNotice type={notice.type} text={notice.text} onDismiss={() => setNotice(null)} />
      )}

      {loadError && (
        <div role="alert" className="academic-surface-card" style={{ borderColor: 'var(--color-danger)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.84rem', color: 'var(--color-danger)' }}>{loadError}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadEvaluations()}>
            Reintentar
          </button>
        </div>
      )}

      {/* Indicadores de avance del grupo */}
      <div className="academic-kpi-grid">
        <StatCard label="Pendientes" value={kpis.pending} />
        <StatCard label="Borradores" value={kpis.drafts} tone="oro" />
        <StatCard label="Parciales (MT o FN)" value={kpis.partial} tone="info" />
        <StatCard label="Completas (MT y FN)" value={kpis.complete} tone="success" />
      </div>

      {/* Controles de grupo y bloque MT/FN */}
      <div
        className="academic-surface-card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          gap: '0.85rem',
        }}
      >
        <div className="academic-filter-field" style={{ flex: '1 1 260px', minWidth: 0 }}>
          <label htmlFor="remote-eval-group-select" className="academic-filter-label">
            Grupo asignado
          </label>
          <select
            id="remote-eval-group-select"
            aria-label="Seleccionar grupo para evaluar"
            className="input-field academic-filter-select"
            value={activeGroup?.id || ''}
            onChange={(e) => onSelectGroup(e.target.value)}
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.subnivel} · {g.idioma} — {g.nombre} ({g.semestrePeriodo})
              </option>
            ))}
          </select>
        </div>

        <div className="academic-filter-field" style={{ flex: '0 1 auto', minWidth: 0 }}>
          <span className="academic-filter-label">Bloque de evaluación</span>
          <div
            role="tablist"
            aria-label="Bloque de evaluación"
            style={{
              display: 'inline-grid',
              gridTemplateColumns: '1fr 1fr',
              border: '1px solid var(--border-color)',
              borderRadius: '7px',
              overflow: 'hidden',
              maxWidth: '100%',
            }}
          >
            {(['MT', 'FN'] as EvaluationBlock[]).map((b) => (
              <button
                key={b}
                type="button"
                role="tab"
                aria-selected={block === b}
                onClick={() => setBlock(b)}
                style={{
                  padding: '0.52rem 0.95rem',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  minHeight: '40px',
                  whiteSpace: 'nowrap',
                  backgroundColor: block === b ? 'var(--ipn-guinda)' : 'var(--bg-alt)',
                  color: block === b ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                {b === 'MT' ? 'Midterm MT (100)' : 'Final FN (100)'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Nota de reglas de captura */}
      <div
        style={{
          fontSize: '0.79rem',
          color: 'var(--text-secondary)',
          backgroundColor: 'var(--bg-alt)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.65rem 0.85rem',
        }}
      >
        Casilla vacía = <strong>Pendiente</strong> (no publicable). Valor <strong>0</strong> =
        calificación válida. Máximo 2 decimales por criterio. Los borradores jamás son visibles
        para el alumno; al publicar MT o FN de forma independiente, el bloque queda bloqueado.
      </div>

      {isFutureGroup && activeGroup && (
        <div
          role="status"
          data-testid="remote-evaluations-future-notice"
          style={{
            backgroundColor: 'var(--color-info-bg)',
            border: '1px solid var(--color-info)',
            borderRadius: '8px',
            padding: '0.9rem 1rem',
            fontSize: '0.84rem',
            color: 'var(--text-main)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.6rem',
          }}
        >
          <Calendar size={17} color="var(--color-info)" style={{ flexShrink: 0 }} />
          <span>
            El grupo <strong>{activeGroup.subnivel}</strong> inicia el{' '}
            <strong>{activeGroup.fechaInicio}</strong>. La captura y publicación de evaluaciones se
            habilitará a partir del inicio del curso.
          </span>
        </div>
      )}

      {isInactiveGroup && activeGroup && (
        <InlineNotice
          type="info"
          text={`El grupo ${activeGroup.subnivel} está inactivo. Las evaluaciones se muestran en modo solo lectura.`}
        />
      )}

      {loading ? (
        <div role="status" className="academic-surface-card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
          Cargando evaluaciones del grupo desde Supabase…
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title="Sin alumnos inscritos en este grupo"
          description="No existen inscripciones activas o acreditadas en este grupo para evaluar."
        />
      ) : (
        <>
          {/* OBS-AC-002 & OBS-AC-003: Tabla de escritorio >= 1024px con Alumno y Acciones FIJAS */}
          <div className="academic-desktop-only-lg">
            <div className="academic-table-scroll" data-testid="teacher-evaluations-desktop-table">
              <table
                className="academic-data-table"
                style={{ minWidth: block === 'FN' ? '1380px' : '1260px' }}
              >
                <thead>
                  <tr>
                    <th className="academic-col-sticky-left" style={{ padding: '0.7rem 0.8rem', textAlign: 'left' }}>
                      Alumno / Identificación
                    </th>
                    {criteriaConfigs.map((c) => (
                      <th key={c.key} className="academic-criterion-th">
                        <div className="academic-criterion-title">
                          {BILINGUAL_CRITERION_LABELS[c.key] || c.label}
                        </div>
                        <span className="academic-criterion-max">máx. {c.maxPoints}</span>
                      </th>
                    ))}
                    <th style={{ padding: '0.7rem 0.6rem', textAlign: 'center', minWidth: '92px', whiteSpace: 'nowrap' }}>
                      Total {block}
                    </th>
                    <th style={{ padding: '0.7rem 0.6rem', textAlign: 'center', minWidth: '125px' }}>
                      Final (MT+FN)/2
                    </th>
                    <th style={{ padding: '0.7rem 0.6rem', textAlign: 'center', minWidth: '140px' }}>
                      Estado
                    </th>
                    <th className="academic-col-sticky-right" style={{ padding: '0.7rem 0.8rem', textAlign: 'center' }}>
                      Acciones
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const isLegacy = r.evalRecordMode !== 'MODERN_EXPLICIT';
                    const isBlockPublished = block === 'MT' ? r.mtPublicada : r.fnPublicada;
                    const pubAt = block === 'MT' ? r.mtPublishedAt : r.fnPublishedAt;
                    const isEditableRow =
                      groupEditable &&
                      !isLegacy &&
                      !isBlockPublished &&
                      (r.estado === 'INSCRITO' || r.estado === 'EN_CURSO');
                    const parsed = parseRow(r.enrollmentId);
                    const inputMap = rawInputs[r.enrollmentId] || {};
                    const hasAnyDraft = parsed.capturedCount > 0;
                    const blockTotalText = isBlockPublished
                      ? formatExactScore(block === 'MT' ? r.mtCalificacion : r.fnCalificacion)
                      : parsed.previewTotal !== null
                      ? formatExactScore(parsed.previewTotal)
                      : 'Pendiente';
                    const finalText =
                      r.mtPublicada && r.fnPublicada && r.calificacionFinalExacta !== null
                        ? formatExactScore(r.calificacionFinalExacta, schema.passingScore)
                        : 'Pendiente';

                    return (
                      <tr
                        key={r.enrollmentId}
                        className={isBlockPublished ? 'academic-eval-row-published' : undefined}
                      >
                        <td className="academic-col-sticky-left" style={{ padding: '0.7rem 0.8rem' }}>
                          <div className="academic-student-name">{r.nombreCompleto}</div>
                          <div className="academic-student-meta">
                            <span className="academic-code-pill">{r.boleta}</span>
                            <span className="academic-code-pill">{r.folio}</span>
                          </div>
                          <input
                            type="text"
                            className="input-field"
                            aria-label={`Observaciones docentes ${block} para ${r.nombreCompleto}`}
                            placeholder={`Observación ${block} (opcional)`}
                            maxLength={1000}
                            disabled={!isEditableRow || Boolean(busyKey)}
                            value={obsInputs[r.enrollmentId] || ''}
                            onChange={(e) =>
                              setObsInputs((prev) => ({ ...prev, [r.enrollmentId]: e.target.value }))
                            }
                            style={{ width: '100%', marginTop: '0.45rem', padding: '0.32rem 0.5rem', fontSize: '0.74rem' }}
                          />
                        </td>

                        {criteriaConfigs.map((c) => {
                          const err = parsed.fieldErrors[c.key];
                          return (
                            <td key={c.key} style={{ padding: '0.65rem 0.45rem', textAlign: 'center' }}>
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`${BILINGUAL_CRITERION_LABELS[c.key] || c.label} para ${r.nombreCompleto} (máximo ${c.maxPoints})`}
                                disabled={!isEditableRow || Boolean(busyKey)}
                                placeholder="Pend."
                                value={inputMap[c.key] ?? ''}
                                onChange={(e) => updateCriterionInput(r.enrollmentId, c.key, e.target.value)}
                                className={`input-field academic-score-input${!isEditableRow ? ' is-readonly' : ''}${err ? ' is-error' : ''}`}
                              />
                              {err && (
                                <div style={{ fontSize: '0.68rem', color: 'var(--color-danger)', marginTop: '3px', maxWidth: '108px', marginInline: 'auto', lineHeight: 1.25 }}>
                                  {err}
                                </div>
                              )}
                            </td>
                          );
                        })}

                        <td style={{ padding: '0.7rem 0.55rem', textAlign: 'center', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                          <div>{blockTotalText}</div>
                          <div style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-muted)', marginTop: '2px' }}>
                            {isBlockPublished ? 'Oficial' : parsed.previewTotal !== null ? 'Preliminar' : `${parsed.capturedCount}/${criteriaConfigs.length}`}
                          </div>
                        </td>

                        <td style={{ padding: '0.7rem 0.55rem', textAlign: 'center', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                          <div>{finalText}</div>
                          {r.acreditado !== null && (
                            <div style={{ marginTop: '4px' }}>
                              <StatusBadge
                                label={r.acreditado ? 'Acreditado' : 'No acreditado'}
                                tone={r.acreditado ? 'success' : 'danger'}
                              />
                            </div>
                          )}
                        </td>

                        <td style={{ padding: '0.7rem 0.55rem', textAlign: 'center' }}>
                          {isLegacy ? (
                            <StatusBadge label="Histórico protegido" tone="neutral" />
                          ) : isBlockPublished ? (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                              <StatusBadge label={`${block} publicado`} tone="success" />
                              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '3px', fontWeight: 600 }}>
                                <Lock size={11} /> Bloqueado
                              </span>
                              {pubAt && (
                                <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                                  {pubAt.slice(0, 10)}
                                </span>
                              )}
                            </div>
                          ) : !hasAnyDraft ? (
                            <StatusBadge label="Pendiente" tone="neutral" />
                          ) : parsed.hasPending ? (
                            <StatusBadge label="Borrador parcial" tone="warning" />
                          ) : (
                            <StatusBadge label="Borrador completo" tone="info" />
                          )}
                        </td>

                        <td className="academic-col-sticky-right" style={{ padding: '0.7rem 0.75rem' }}>
                          {isEditableRow ? (
                            <div className="academic-eval-actions-stack">
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                disabled={Boolean(busyKey) || parsed.hasInvalid}
                                onClick={() => void handleSaveDraft(r)}
                                data-testid={`btn-save-draft-${r.enrollmentId}`}
                              >
                                <Save size={13} />{' '}
                                {busyKey === `draft:${r.enrollmentId}` ? 'Guardando…' : 'Guardar borrador'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={Boolean(busyKey) || parsed.hasInvalid || parsed.hasPending}
                                onClick={() => handleRequestPublish(r)}
                                data-testid={`btn-publish-${block.toLowerCase()}-${r.enrollmentId}`}
                              >
                                <CheckCircle2 size={13} />{' '}
                                {busyKey === `pub:${r.enrollmentId}` ? 'Publicando…' : `Publicar ${block}`}
                              </button>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', paddingTop: '0.2rem' }}>
                              <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                                <Lock size={12} /> Solo lectura
                              </span>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* OBS-AC-003 & OBS-AC-004: Tarjetas responsivas para móvil y tablet (< 1024px) */}
          <div className="academic-mobile-only-lg" data-testid="teacher-evaluations-mobile-cards">
            {rows.map((r) => {
              const isLegacy = r.evalRecordMode !== 'MODERN_EXPLICIT';
              const isBlockPublished = block === 'MT' ? r.mtPublicada : r.fnPublicada;
              const pubAt = block === 'MT' ? r.mtPublishedAt : r.fnPublishedAt;
              const isEditableRow =
                groupEditable &&
                !isLegacy &&
                !isBlockPublished &&
                (r.estado === 'INSCRITO' || r.estado === 'EN_CURSO');
              const parsed = parseRow(r.enrollmentId);
              const inputMap = rawInputs[r.enrollmentId] || {};
              const hasAnyDraft = parsed.capturedCount > 0;
              const blockTotalText = isBlockPublished
                ? formatExactScore(block === 'MT' ? r.mtCalificacion : r.fnCalificacion)
                : parsed.previewTotal !== null
                ? formatExactScore(parsed.previewTotal)
                : 'Pendiente';
              const finalText =
                r.mtPublicada && r.fnPublicada && r.calificacionFinalExacta !== null
                  ? formatExactScore(r.calificacionFinalExacta, schema.passingScore)
                  : 'Pendiente';
              const cardStateClass = isBlockPublished
                ? 'is-published'
                : hasAnyDraft
                ? 'is-draft'
                : 'is-pending';

              return (
                <article
                  key={`card-${r.enrollmentId}`}
                  className={`academic-mobile-card ${cardStateClass}`}
                  aria-label={`Evaluación ${block} de ${r.nombreCompleto}`}
                >
                  {/* Encabezado alumno + estado */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                      <div className="academic-student-name">{r.nombreCompleto}</div>
                      <div className="academic-student-meta">
                        <span className="academic-code-pill">{r.boleta}</span>
                        <span className="academic-code-pill">{r.folio}</span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                      {isLegacy ? (
                        <StatusBadge label="Histórico protegido" tone="neutral" />
                      ) : isBlockPublished ? (
                        <>
                          <StatusBadge label={`${block} publicado`} tone="success" />
                          <span style={{ fontSize: '0.69rem', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                            <Lock size={11} /> Bloqueado{pubAt ? ` · ${pubAt.slice(0, 10)}` : ''}
                          </span>
                        </>
                      ) : !hasAnyDraft ? (
                        <StatusBadge label="Pendiente" tone="neutral" />
                      ) : parsed.hasPending ? (
                        <StatusBadge label="Borrador parcial" tone="warning" />
                      ) : (
                        <StatusBadge label="Borrador completo" tone="info" />
                      )}
                    </div>
                  </div>

                  {/* Criterios MT (5) o FN (6) */}
                  <div className="academic-mobile-criteria-grid">
                    {criteriaConfigs.map((c) => {
                      const err = parsed.fieldErrors[c.key];
                      const fieldId = `mobile-${block}-${r.enrollmentId}-${c.key}`;
                      return (
                        <div key={c.key} className="academic-mobile-criterion-box">
                          <label htmlFor={fieldId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.35rem', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
                            <span>{BILINGUAL_CRITERION_LABELS[c.key] || c.label}</span>
                            <span className="academic-criterion-max">máx. {c.maxPoints}</span>
                          </label>
                          <input
                            id={fieldId}
                            type="text"
                            inputMode="decimal"
                            disabled={!isEditableRow || Boolean(busyKey)}
                            placeholder="Pendiente"
                            value={inputMap[c.key] ?? ''}
                            onChange={(e) => updateCriterionInput(r.enrollmentId, c.key, e.target.value)}
                            className={`input-field academic-score-input${!isEditableRow ? ' is-readonly' : ''}${err ? ' is-error' : ''}`}
                          />
                          {err && (
                            <div style={{ fontSize: '0.69rem', color: 'var(--color-danger)', lineHeight: 1.25 }}>
                              {err}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Observaciones del bloque */}
                  <div className="academic-filter-field">
                    <label htmlFor={`mobile-obs-${block}-${r.enrollmentId}`} className="academic-filter-label">
                      Observaciones {block} (opcional)
                    </label>
                    <input
                      id={`mobile-obs-${block}-${r.enrollmentId}`}
                      type="text"
                      className="input-field"
                      placeholder={`Observación docente para ${block}`}
                      maxLength={1000}
                      disabled={!isEditableRow || Boolean(busyKey)}
                      value={obsInputs[r.enrollmentId] || ''}
                      onChange={(e) =>
                        setObsInputs((prev) => ({ ...prev, [r.enrollmentId]: e.target.value }))
                      }
                      style={{ padding: '0.45rem 0.65rem', fontSize: '0.82rem' }}
                    />
                  </div>

                  {/* Resumen de totales */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.5rem' }}>
                    <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '7px', padding: '0.55rem 0.7rem' }}>
                      <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--text-muted)' }}>Total {block}</div>
                      <div style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-main)', fontVariantNumeric: 'tabular-nums' }}>
                        {blockTotalText}
                      </div>
                    </div>
                    <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '7px', padding: '0.55rem 0.7rem' }}>
                      <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--text-muted)' }}>Final (MT+FN)/2</div>
                      <div style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-main)', fontVariantNumeric: 'tabular-nums', display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <span>{finalText}</span>
                        {r.acreditado !== null && (
                          <StatusBadge
                            label={r.acreditado ? 'Acreditado' : 'No acreditado'}
                            tone={r.acreditado ? 'success' : 'danger'}
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Pie de acciones dedicado por alumno (siempre visible, sin publicación masiva) */}
                  {isEditableRow ? (
                    <div className="academic-mobile-actions-row">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={Boolean(busyKey) || parsed.hasInvalid}
                        onClick={() => void handleSaveDraft(r)}
                        data-testid={`mobile-btn-save-draft-${r.enrollmentId}`}
                      >
                        <Save size={14} />{' '}
                        {busyKey === `draft:${r.enrollmentId}` ? 'Guardando…' : 'Guardar borrador'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={Boolean(busyKey) || parsed.hasInvalid || parsed.hasPending}
                        onClick={() => handleRequestPublish(r)}
                        data-testid={`mobile-btn-publish-${block.toLowerCase()}-${r.enrollmentId}`}
                      >
                        <CheckCircle2 size={14} />{' '}
                        {busyKey === `pub:${r.enrollmentId}` ? 'Publicando…' : `Publicar ${block}`}
                      </button>
                    </div>
                  ) : (
                    <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.5rem', fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}>
                      <Lock size={13} /> Bloque en solo lectura (no editable)
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}

      <ConfirmModal
        isOpen={Boolean(confirmPublish)}
        title={`Confirmar publicación de evaluación ${confirmPublish?.block || ''}`}
        message={
          confirmPublish
            ? `Estás por publicar el bloque ${confirmPublish.block} para ${confirmPublish.studentName} (total preliminar ${formatExactScore(confirmPublish.previewTotal)}/100; el servidor calculará y validará el resultado final). Una vez publicada, la evaluación ${confirmPublish.block} quedará bloqueada contra modificaciones y será visible para el alumno.`
            : ''
        }
        confirmLabel={`Sí, publicar ${confirmPublish?.block || ''}`}
        onConfirm={() => void handleConfirmPublish()}
        onCancel={() => setConfirmPublish(null)}
      />
    </div>
  );
};
