# AGENT.md

## Flujo de trabajo para cambios en este repositorio

- Hacer un commit por cada cambio lógico realizado (no mezclar cambios no relacionados).
- Usar mensajes de commit claros y descriptivos (convencional cuando aplique: ix:, eat:, chore:).
- Antes de commitear, ejecutar pruebas relevantes (
pm test cuando aplique) y confirmar que pasan.
- No commitear secretos, .env, datos locales sensibles (data/local-store*.json) ni archivos temporales.
- Si un cambio incluye seguridad/acceso, documentar en el commit/README qué endpoint o flujo quedó protegido.
