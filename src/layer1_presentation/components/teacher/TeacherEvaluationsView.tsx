// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: D.6 / D.7 / D.8 EVALUACIONES MT, FN Y PUBLICACIÓN INDEPENDIENTE
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import {
  CELEX_DEFAULT_EVALUATION_SCHEMA,
  evaluateFnCriteria,
  evaluateMtCriteria,
  formatExactScore,
} from '../../../layer2_business/gradeService';
import {
  parseScoreInput,
  type EvaluationBlock,
} from '../../../layer2_business/teacherPortalRules';
import {
  teacherPortalService,
  type TeacherEvaluationRow,
  type TeacherGroup,
} from '../../../layer2_business/teacherPortalService';
import { ConfirmModal, EmptyState, SectionHeader, StatusBadge } from './teacherUi';

const BILINGUAL_CRITERION_LABELS: Record<string, string> = {
  mt_uso_idioma: 'Use of Language / Uso del idioma',
  mt_recepcion_auditiva: 'Listening / Recepción auditiva',
  mt_recepcion_escrita: 'Reading / Recepción escrita',
  mt_ti_actividades: 'Integrative / Primeras actividades TI',
  mt_writing: 'Writing / Producción escrita',
  fn_uso_idioma: 'Use of Language / Uso del idioma',
  fn_recepcion_auditiva: 'Listening / Recepción auditiva',
  fn_proyecto_lectura: 'Reading Project / Proyecto de lectura',
  fn_ti_escrita: 'Final Writing / Evidencia final escrita',
  fn_ti_oral: 'Final Oral / Evidencia final oral',
  fn_ti_etapas_restantes: 'Integrative / Etapas restantes TI',
};

type PendingConfirmAction =
  | { kind: 'ROW'; enrollmentId: string; studentName: string; block: EvaluationBlock }
  | { kind: 'GROUP'; groupId: string; groupCode: string; block: EvaluationBlock };

export const TeacherEvaluationsView: React.FC<{
  groups: TeacherGroup[];
  selectedGroupId: string;
  version: number;
  onSelectGroup: (groupId: string) => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}> = ({ groups, selectedGroupId, version, onSelectGroup, onSuccess, onError }) => {
  const schema = CELEX_DEFAULT_EVALUATION_SCHEMA;
  const activeGroup = groups.find((g) => g.groupId === selectedGroupId) || groups[0] || null;
  const [block, setBlock] = useState<EvaluationBlock>('MT');
  const [rawInputs, setRawInputs] = useState<Record<string, Record<string, string>>>({});
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);

  const evalRes = useMemo(
    () => (activeGroup ? teacherPortalService.getEvaluationRows(activeGroup.groupId) : null),
    [activeGroup?.groupId, version]
  );
  const rows: TeacherEvaluationRow[] = evalRes && evalRes.ok ? evalRes.data : [];

  const criteriaConfigs = block === 'MT' ? schema.mtCriteria : schema.fnCriteria;

  useEffect(() => {
    const next: Record<string, Record<string, string>> = {};
    for (const r of rows) {
      const sourceMap = block === 'MT' ? r.draftMtValues : r.draftFnValues;
      const map: Record<string, string> = {};
      for (const c of criteriaConfigs) {
        const val = sourceMap[c.key];
        map[c.key] = val === null || val === undefined ? '' : String(val);
      }
      next[r.enrollment.id] = map;
    }
    setRawInputs(next);
  }, [activeGroup?.groupId, block, version]);

  const parseRowInputs = (enrollmentId: string) => {
    const inputMap = rawInputs[enrollmentId] || {};
    const numericValues: Record<string, number | null> = {};
    const fieldErrors: Record<string, string> = {};
    let hasInvalid = false;
    let hasPending = false;

    for (const c of criteriaConfigs) {
      const raw = inputMap[c.key] ?? '';
      const parsed = parseScoreInput(raw, c.maxPoints);
      if (parsed.status === 'INVALID') {
        hasInvalid = true;
        fieldErrors[c.key] = parsed.error;
        numericValues[c.key] = null;
      } else if (parsed.status === 'PENDING') {
        hasPending = true;
        numericValues[c.key] = null;
      } else {
        numericValues[c.key] = parsed.score;
      }
    }

    const preview =
      block === 'MT'
        ? evaluateMtCriteria(numericValues, schema)
        : evaluateFnCriteria(numericValues, schema);

    return { numericValues, fieldErrors, hasInvalid, hasPending, previewTotal: hasInvalid || hasPending ? null : preview.total };
  };

  const handleSaveRowDraft = (row: TeacherEvaluationRow): boolean => {
    const parsed = parseRowInputs(row.enrollment.id);
    if (parsed.hasInvalid) {
      const firstErr = Object.values(parsed.fieldErrors)[0];
      onError(`Corrige la captura de ${row.enrollment.alumnoNombre}: ${firstErr}`);
      return false;
    }
    const res = teacherPortalService.saveEvaluationDraft(
      row.enrollment.id,
      block,
      parsed.numericValues
    );
    if (!res.ok) {
      onError(res.error);
      return false;
    }
    onSuccess(`Borrador ${block} guardado para ${row.enrollment.alumnoNombre}.`);
    return true;
  };

  const handleSaveAllGroupDrafts = () => {
    let savedCount = 0;
    for (const r of rows) {
      const isPub = block === 'MT' ? r.mtPublished : r.fnPublished;
      if (isPub || r.legacyOnly) continue;
      const parsed = parseRowInputs(r.enrollment.id);
      if (parsed.hasInvalid) {
        onError(`Hay valores inválidos en ${r.enrollment.alumnoNombre}; corrígelos antes de guardar el grupo.`);
        return;
      }
      const res = teacherPortalService.saveEvaluationDraft(
        r.enrollment.id,
        block,
        parsed.numericValues
      );
      if (!res.ok) {
        onError(res.error);
        return;
      }
      savedCount++;
    }
    onSuccess(`Borradores ${block} guardados para ${savedCount} alumno(s) editables.`);
  };

  const handleRequestPublishRow = (row: TeacherEvaluationRow) => {
    const parsed = parseRowInputs(row.enrollment.id);
    if (parsed.hasInvalid) {
      const firstErr = Object.values(parsed.fieldErrors)[0];
      onError(`Corrige los valores de ${row.enrollment.alumnoNombre}: ${firstErr}`);
      return;
    }
    if (parsed.hasPending) {
      onError(`Todos los criterios de ${block} para ${row.enrollment.alumnoNombre} deben capturarse antes de publicar (0 puntos es válido; vacío es pendiente).`);
      return;
    }
    setConfirmAction({
      kind: 'ROW',
      enrollmentId: row.enrollment.id,
      studentName: row.enrollment.alumnoNombre,
      block,
    });
  };

  const handleRequestPublishGroup = () => {
    if (!activeGroup) return;
    // Validar que no haya errores de formato en filas abiertas
    for (const r of rows) {
      const isPub = block === 'MT' ? r.mtPublished : r.fnPublished;
      if (isPub || r.legacyOnly) continue;
      const parsed = parseRowInputs(r.enrollment.id);
      if (parsed.hasInvalid) {
        onError(`Corrige el valor inválido de ${r.enrollment.alumnoNombre} antes de publicar.`);
        return;
      }
    }
    setConfirmAction({
      kind: 'GROUP',
      groupId: activeGroup.groupId,
      groupCode: activeGroup.codigo,
      block,
    });
  };

  const handleConfirmPublish = () => {
    if (!confirmAction) return;
    const action = confirmAction;
    setConfirmAction(null);

    if (action.kind === 'ROW') {
      const row = rows.find((r) => r.enrollment.id === action.enrollmentId);
      if (row) {
        const parsed = parseRowInputs(row.enrollment.id);
        if (parsed.hasInvalid || parsed.hasPending) {
          onError('No fue posible publicar: faltan criterios o hay valores inválidos.');
          return;
        }
        const draftSave = teacherPortalService.saveEvaluationDraft(
          row.enrollment.id,
          action.block,
          parsed.numericValues
        );
        if (!draftSave.ok) {
          onError(draftSave.error);
          return;
        }
      }
      const res = teacherPortalService.publishEvaluation(action.enrollmentId, action.block);
      if (!res.ok) {
        onError(res.error);
        return;
      }
      onSuccess(
        `Evaluación ${action.block} publicada para ${action.studentName} y habilitada para consulta del alumno.`
      );
    } else {
      // Sincronizar borradores válidos completos antes de publicar por grupo
      for (const r of rows) {
        const isPub = action.block === 'MT' ? r.mtPublished : r.fnPublished;
        if (isPub || r.legacyOnly) continue;
        const parsed = parseRowInputs(r.enrollment.id);
        if (!parsed.hasInvalid) {
          teacherPortalService.saveEvaluationDraft(
            r.enrollment.id,
            action.block,
            parsed.numericValues
          );
        }
      }
      const res = teacherPortalService.publishGroupBlock(action.groupId, action.block);
      if (!res.ok) {
        onError(res.error);
        return;
      }
      onSuccess(
        `Publicación grupal ${action.block} (${action.groupCode}): ${res.data.published} publicada(s), ${res.data.skippedIncomplete} incompleta(s) omitida(s), ${res.data.alreadyPublished} ya publicada(s).`
      );
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
      <SectionHeader
        title="Evaluaciones MT y FN"
        subtitle={`Esquema oficial ${schema.id} (v${schema.version}) · Final = (MT + FN) / 2 · Mínima aprobatoria: ${schema.passingScore}`}
      />

      {/* Controles de grupo y bloque */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.95rem',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
          <select
            aria-label="Seleccionar grupo para evaluar"
            value={activeGroup?.groupId || ''}
            onChange={(e) => onSelectGroup(e.target.value)}
            style={{
              padding: '0.48rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.85rem',
            }}
          >
            {groups.map((g) => (
              <option key={g.groupId} value={g.groupId}>
                {g.codigo} — {g.nombre} ({g.enrollments.length})
              </option>
            ))}
          </select>

          <div style={{ display: 'inline-flex', border: '1px solid var(--border-color)', borderRadius: '6px', overflow: 'hidden' }}>
            {(['MT', 'FN'] as EvaluationBlock[]).map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBlock(b)}
                style={{
                  padding: '0.45rem 0.9rem',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  backgroundColor: block === b ? 'var(--ipn-guinda)' : 'var(--bg-alt)',
                  color: block === b ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                {b === 'MT' ? 'Evaluación MT (100)' : 'Evaluación FN (100)'}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleSaveAllGroupDrafts}
            disabled={rows.length === 0}
          >
            Guardar borradores del grupo
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleRequestPublishGroup}
            disabled={rows.length === 0}
          >
            <CheckCircle2 size={14} /> Publicar completas del grupo
          </button>
        </div>
      </div>

      {/* Nota sobre regla de 0 vs pendiente y redondeo */}
      <div
        style={{
          fontSize: '0.78rem',
          color: 'var(--text-secondary)',
          backgroundColor: 'var(--bg-alt)',
          border: '1px solid var(--border-color)',
          borderRadius: '6px',
          padding: '0.6rem 0.85rem',
        }}
      >
        Casilla vacía = <strong>Pendiente</strong> (no publicable). Valor <strong>0</strong> = puntuación válida. Los borradores no son visibles para el alumno hasta que publiques MT o FN de manera independiente.
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="Sin alumnos inscritos en este grupo"
          description="Selecciona otro grupo asignado para capturar evaluaciones MT y FN."
        />
      ) : (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            overflowX: 'auto',
          }}
        >
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', minWidth: '920px' }}>
            <thead>
              <tr
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  borderBottom: '1px solid var(--border-color)',
                  textAlign: 'left',
                  color: 'var(--text-secondary)',
                }}
              >
                <th style={{ padding: '0.65rem 0.7rem' }}>Alumno</th>
                {criteriaConfigs.map((c) => (
                  <th key={c.key} style={{ padding: '0.65rem 0.45rem', textAlign: 'center', minWidth: '88px' }}>
                    <div>{BILINGUAL_CRITERION_LABELS[c.key] || c.label}</div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>(máx. {c.maxPoints})</div>
                  </th>
                ))}
                <th style={{ padding: '0.65rem 0.6rem', textAlign: 'center' }}>Total {block}</th>
                <th style={{ padding: '0.65rem 0.6rem', textAlign: 'center' }}>Final (MT+FN)/2</th>
                <th style={{ padding: '0.65rem 0.6rem', textAlign: 'center' }}>Estado</th>
                <th style={{ padding: '0.65rem 0.7rem', textAlign: 'right' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isPub = block === 'MT' ? r.mtPublished : r.fnPublished;
                const pubAt = block === 'MT' ? r.mtPublishedAt : r.fnPublishedAt;
                const isReadOnly = isPub || r.legacyOnly;
                const parsed = parseRowInputs(r.enrollment.id);
                const inputMap = rawInputs[r.enrollment.id] || {};
                const blockTotalText = isPub
                  ? formatExactScore(block === 'MT' ? r.mtSummary.total : r.fnSummary.total)
                  : parsed.previewTotal !== null
                  ? formatExactScore(parsed.previewTotal)
                  : 'Pendiente';

                return (
                  <tr key={r.enrollment.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '0.65rem 0.7rem', color: 'var(--text-main)' }}>
                      <div style={{ fontWeight: 700 }}>{r.enrollment.alumnoNombre}</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                        {r.enrollment.alumnoBoleta} · {r.enrollment.folio}
                      </div>
                    </td>

                    {criteriaConfigs.map((c) => {
                      const err = parsed.fieldErrors[c.key];
                      const val = inputMap[c.key] ?? '';
                      return (
                        <td key={c.key} style={{ padding: '0.5rem 0.4rem', textAlign: 'center', verticalAlign: 'top' }}>
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={isReadOnly}
                            value={val}
                            placeholder="Pend."
                            aria-label={`${c.label} para ${r.enrollment.alumnoNombre}`}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setRawInputs((prev) => ({
                                ...prev,
                                [r.enrollment.id]: {
                                  ...(prev[r.enrollment.id] || {}),
                                  [c.key]: nextVal,
                                },
                              }));
                            }}
                            style={{
                              width: '68px',
                              padding: '0.36rem 0.4rem',
                              textAlign: 'center',
                              borderRadius: '5px',
                              border: err ? '1px solid var(--ipn-guinda)' : '1px solid var(--border-color)',
                              backgroundColor: isReadOnly ? 'var(--bg-alt)' : 'var(--bg-card)',
                              color: 'var(--text-main)',
                              fontSize: '0.82rem',
                            }}
                          />
                          {err && (
                            <div style={{ fontSize: '0.66rem', color: 'var(--ipn-guinda)', marginTop: '2px' }}>
                              {err}
                            </div>
                          )}
                        </td>
                      );
                    })}

                    <td style={{ padding: '0.65rem 0.6rem', textAlign: 'center', fontWeight: 700, color: 'var(--text-main)' }}>
                      {blockTotalText}
                    </td>

                    <td style={{ padding: '0.65rem 0.6rem', textAlign: 'center' }}>
                      {r.finalScore !== null ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                          <strong style={{ color: 'var(--header-sub-guinda)', fontSize: '0.9rem' }}>
                            {r.finalScoreText}
                          </strong>
                          <StatusBadge
                            label={r.accredited ? 'Acreditado' : 'No acreditado'}
                            tone={r.accredited ? 'success' : 'danger'}
                          />
                        </div>
                      ) : (
                        <span style={{ color: 'var(--text-muted)', fontSize: '0.76rem' }}>
                          {r.mtPublished || r.fnPublished ? 'Parcial' : 'Pendiente'}
                        </span>
                      )}
                    </td>

                    <td style={{ padding: '0.65rem 0.6rem', textAlign: 'center' }}>
                      {r.legacyOnly ? (
                        <StatusBadge label="Histórico (solo lectura)" tone="neutral" />
                      ) : isPub ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                          <StatusBadge label={`${block} Publicada`} tone="success" />
                          {pubAt && (
                            <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                              {pubAt.slice(0, 10)}
                            </span>
                          )}
                        </div>
                      ) : Object.values(block === 'MT' ? r.draftMtValues : r.draftFnValues).some((v) => v !== null) ? (
                        <StatusBadge label="Borrador" tone="warning" />
                      ) : (
                        <StatusBadge label="Pendiente" tone="neutral" />
                      )}
                    </td>

                    <td style={{ padding: '0.65rem 0.7rem', textAlign: 'right' }}>
                      {isReadOnly ? (
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Bloque cerrado</span>
                      ) : (
                        <div style={{ display: 'inline-flex', gap: '0.35rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleSaveRowDraft(r)}
                          >
                            Guardar borrador
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handleRequestPublishRow(r)}
                          >
                            Publicar {block}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmModal
        isOpen={confirmAction !== null}
        title="Confirmar publicación de evaluación"
        message={
          confirmAction?.kind === 'ROW'
            ? `La publicación de ${confirmAction.block} para ${confirmAction.studentName} es definitiva desde este portal y será visible de inmediato en el Portal del Alumno.`
            : `Se publicarán las evaluaciones ${confirmAction?.block} completas del grupo ${confirmAction?.groupCode}. La publicación es definitiva desde este portal y será visible para los alumnos.`
        }
        confirmLabel="Sí, publicar"
        onConfirm={handleConfirmPublish}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};
