import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuthModal } from '../../layer1_presentation/components/AuthModal';
import { SessionInactivityModal } from '../../layer1_presentation/components/SessionInactivityModal';

const projectRoot = resolve(__dirname, '../../..');
const srcRoot = resolve(__dirname, '../..');

describe('Fase P1.0.1 (INC-001) — Modales responsivos con dvh, scroll interno y bloqueo de fondo', () => {
  it('[INC001-01] index.html habilita viewport-fit=cover para soportar áreas seguras móviles', () => {
    const html = readFileSync(resolve(projectRoot, 'index.html'), 'utf8');
    expect(html).toContain('viewport-fit=cover');
  });

  it('[INC001-02] index.css define altura dinámica dvh con respaldo vh, safe-area y scroll vertical exclusivo en .modal-body', () => {
    const css = readFileSync(resolve(srcRoot, 'index.css'), 'utf8');

    expect(css).toContain('height: 100vh;');
    expect(css).toContain('height: 100dvh;');
    expect(css).toContain('env(safe-area-inset-top, 0px)');
    expect(css).toContain('env(safe-area-inset-bottom, 0px)');
    expect(css).toContain('.modal-overlay.modal-overlay-locked');
    expect(css).toContain('.modal-content.responsive-modal-dialog');
    expect(css).toContain('.responsive-modal-dialog > .modal-header');
    expect(css).toContain('.responsive-modal-dialog > .modal-body');
    expect(css).toContain('min-height: 0;');
    expect(css).toContain('overflow-y: auto;');
    expect(css).toContain('overflow-x: hidden;');
    expect(css).toContain('overscroll-behavior: contain;');
    expect(css).toContain('touch-action: pan-y;');
    expect(css).toContain('minmax(min(230px, 100%), 1fr)');
    expect(css).toContain('.auth-form-grid-2');
    expect(css).toContain('@media (max-height: 540px)');
  });

  it('[INC001-03] AuthModal renderiza el selector de 4 portales con estructura flex-column, diálogo accesible y botón de cierre en cabecera fija', () => {
    const html = renderToStaticMarkup(
      React.createElement(AuthModal, {
        isOpen: true,
        initialPortalContext: null,
        onClose: () => {},
        onSuccess: () => {},
      })
    );

    expect(html).toContain('modal-overlay modal-overlay-locked');
    expect(html).toContain('modal-content responsive-modal-dialog auth-modal-dialog');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="auth-modal-title"');
    expect(html).toContain('aria-label="Cerrar modal de autenticación"');
    expect(html).toContain('auth-portal-grid');
    expect(html).toContain('Portal del alumno');
    expect(html).toContain('Portal docente');
    expect(html).toContain('Portal de coordinación');
    expect(html).toContain('Portal administrativo');
  });

  it('[INC001-04] AuthModal en contextos de login y registro conserva la estructura scrollable y grids responsivos sin desbordamiento', () => {
    const alumnoHtml = renderToStaticMarkup(
      React.createElement(AuthModal, {
        isOpen: true,
        initialPortalContext: 'alumno',
        onClose: () => {},
        onSuccess: () => {},
      })
    );

    expect(alumnoHtml).toContain('auth-modal-tabs');
    expect(alumnoHtml).toContain('Iniciar sesión');
    expect(alumnoHtml).toContain('Registro nuevo');
    expect(alumnoHtml).toContain('¿Problemas con tu contraseña?');

    const authModalSource = readFileSync(
      resolve(srcRoot, 'layer1_presentation/components/AuthModal.tsx'),
      'utf8'
    );
    expect(authModalSource).toContain('useBodyScrollLock(isOpen)');
    expect(authModalSource).toContain('auth-form-grid-2');
    expect(authModalSource).toContain('modalBodyRef');
  });

  it('[INC001-05] SessionInactivityModal y el modal de seguridad de contraseña adoptan bloqueo de fondo y layout scrollable dvh', () => {
    const inactivityHtml = renderToStaticMarkup(
      React.createElement(SessionInactivityModal, {
        isOpen: true,
        remainingSeconds: 95,
        onExtend: () => {},
        onLogout: () => {},
      })
    );

    expect(inactivityHtml).toContain('modal-overlay modal-overlay-locked');
    expect(inactivityHtml).toContain('modal-content responsive-modal-dialog');
    expect(inactivityHtml).toContain('modal-header auth-modal-header');
    expect(inactivityHtml).toContain('modal-body');

    const profileSource = readFileSync(
      resolve(srcRoot, 'layer1_presentation/components/StudentProfileView.tsx'),
      'utf8'
    );
    expect(profileSource).toContain('useBodyScrollLock(showPasswordModal)');
    expect(profileSource).toContain('modal-overlay modal-overlay-locked');
    expect(profileSource).toContain('modal-content responsive-modal-dialog');
  });

  it('[INC001-06] useBodyScrollLock implementa conteo de referencias, posición fija en body y restauración segura', () => {
    const hookSource = readFileSync(
      resolve(srcRoot, 'layer1_presentation/hooks/useBodyScrollLock.ts'),
      'utf8'
    );
    expect(hookSource).toContain('activeScrollLockCount');
    expect(hookSource).toContain("html.style.overflow = 'hidden'");
    expect(hookSource).toContain("body.style.overflow = 'hidden'");
    expect(hookSource).toContain("body.style.position = 'fixed'");
    expect(hookSource).toContain("body.dataset.sisaeScrollLocked = 'true'");
    expect(hookSource).toContain('delete body.dataset.sisaeScrollLocked');
  });
});
