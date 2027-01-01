# Configurar el repositorio en GitHub

Estos ajustes se hacen una vez, en la web de GitHub, con el repositorio ya creado.

## Proteger `main` y exigir tu aprobación

1. **Settings → Rules → Rulesets → New branch ruleset.** Nombre: `main`. Enforcement status: **Active**.
2. **Target branches → Add target → Include default branch.**
3. Marca:
   - **Restrict deletions** y **Block force pushes**.
   - **Require a pull request before merging**, con **Required approvals: 1**, **Dismiss stale pull request approvals when new commits are pushed** y **Require review from Code Owners**.
   - **Require status checks to pass**, y añade `comprobar` (aparece cuando la CI se ha ejecutado al menos una vez).
4. En **Bypass list** añade el rol **Repository admin**, con la opción **For pull requests only**. Sin esto no podrías integrar tus propios PR, porque nadie puede aprobar el suyo.

`.github/CODEOWNERS` te pone como revisor de todo.

## Secretos

**Settings → Advanced Security** (o **Code security**): activa **Secret scanning**, **Push protection** y **Dependabot alerts**. Son gratis en repositorios públicos.

Este repositorio no necesita ningún secreto en GitHub Actions. No añadas ninguno.

## Pull requests de forks

- **Settings → Actions → General → Approval for running fork pull request workflows**: elige la opción que exige aprobación a todos los colaboradores externos.
- En la misma página, **Workflow permissions**: **Read repository contents**.
- La CI usa `pull_request`, no `pull_request_target`: el código de un fork se ejecuta sin secretos y con permiso de solo lectura.
- Vercel pide autorización antes de desplegar un PR de un fork. Mira el código antes de darla.

## Invitar a colaboradores

Para proponer cambios no hace falta invitar a nadie: basta un fork. Si quieres que alguien cree ramas en el repositorio, **Settings → Collaborators → Add people**. Ser colaborador en GitHub no da acceso a la web ni a la base de datos.
