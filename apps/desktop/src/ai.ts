import { useSyncExternalStore } from 'react'
import { ArrowRight, Check, HelpCircle, Languages, Lightbulb, PenLine, Text, type LucideIcon } from 'lucide-react'

// ── interruptor general: con la IA apagada no aparece en ningún sitio ──
const AI_OFF_KEY = 'onyx.ai.off'
const aiListeners = new Set<() => void>()

export function aiEnabled(): boolean {
  try {
    return localStorage.getItem(AI_OFF_KEY) !== '1'
  } catch {
    return true
  }
}

export function setAiEnabled(on: boolean) {
  try {
    if (on) localStorage.removeItem(AI_OFF_KEY)
    else localStorage.setItem(AI_OFF_KEY, '1')
  } catch {
    // sin almacenamiento: dura lo que la sesión
  }
  aiListeners.forEach((f) => f())
}

export function useAiEnabled(): boolean {
  return useSyncExternalStore(
    (f) => {
      aiListeners.add(f)
      return () => aiListeners.delete(f)
    },
    aiEnabled,
  )
}

/** Puente entre el asistente de IA y la nota abierta (lo registra el editor). */
export interface AiBridge {
  /** Selección (Markdown, vacía si no hay), nota entera y título */
  context: () => { selection: string; note: string; title: string }
  /** Inserta Markdown sustituyendo la selección o debajo del bloque actual */
  insert: (markdown: string, mode: 'replace' | 'below') => void
}

export interface AiPreset {
  id: string
  icon: LucideIcon
  /** Instrucción para el modelo */
  prompt: string
}

/** Acciones rápidas (la instrucción va en el idioma de la interfaz). */
export const AI_PRESETS: Record<'es' | 'en', AiPreset[]> = {
  es: [
    { id: 'improve', icon: PenLine, prompt: 'Mejora la redacción: más claro y fluido, con el mismo significado y tono. Devuelve solo el texto revisado.' },
    { id: 'fix', icon: Check, prompt: 'Corrige la ortografía y la gramática sin cambiar el estilo. Devuelve solo el texto corregido.' },
    { id: 'summarize', icon: Text, prompt: 'Resume el texto en unas pocas frases o viñetas.' },
    { id: 'continue', icon: ArrowRight, prompt: 'Continúa escribiendo a partir del texto, con el mismo estilo y voz. Devuelve solo la continuación.' },
    { id: 'explain', icon: HelpCircle, prompt: 'Explica el texto de forma sencilla.' },
    { id: 'ideas', icon: Lightbulb, prompt: 'Propón ideas relacionadas o próximos pasos, en una lista.' },
    { id: 'translate', icon: Languages, prompt: 'Traduce el texto al inglés (o al español si ya está en inglés). Devuelve solo la traducción.' },
  ],
  en: [
    { id: 'improve', icon: PenLine, prompt: 'Improve the writing: clearer and smoother, same meaning and tone. Return only the revised text.' },
    { id: 'fix', icon: Check, prompt: 'Fix spelling and grammar without changing the style. Return only the corrected text.' },
    { id: 'summarize', icon: Text, prompt: 'Summarize the text in a few sentences or bullet points.' },
    { id: 'continue', icon: ArrowRight, prompt: 'Continue writing from the text, with the same style and voice. Return only the continuation.' },
    { id: 'explain', icon: HelpCircle, prompt: 'Explain the text in simple terms.' },
    { id: 'ideas', icon: Lightbulb, prompt: 'Suggest related ideas or next steps, as a list.' },
    { id: 'translate', icon: Languages, prompt: 'Translate the text into Spanish (or into English if it is already Spanish). Return only the translation.' },
  ],
}

export function systemPrompt(lang: 'es' | 'en'): string {
  return lang === 'es'
    ? 'Eres el asistente de escritura de Onyx, una app de notas en Markdown compatible con Obsidian. Responde en el idioma del texto de la nota. Escribe Markdown limpio (sin bloque de código alrededor) que pueda insertarse tal cual en la nota, y no añadas explicaciones ni preámbulos salvo que se pidan.'
    : 'You are the writing assistant of Onyx, a Markdown notes app compatible with Obsidian. Reply in the language of the note text. Write clean Markdown (not wrapped in a code block) that can be inserted into the note as is, and add no explanations or preambles unless asked.'
}
