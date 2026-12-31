// Which narration voice a project uses when none was chosen. Kept in src so the
// domain layer does not depend on the engine folders.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
const home = join(import.meta.dirname, '../engines/tts')
export const ready = () =>
  ['.venv/bin/python', 'model/model.safetensors', 'model/speech_tokenizer/model.safetensors'].every((path) =>
    existsSync(join(home, path))
  )
export const defaultVoice = () => (ready() ? 'Serena' : 'Tingting')
