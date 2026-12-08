export type BoldColourState = { isOff: boolean }

declare module 'claude-code' {
  interface PluginState {
    'bold-colour': { isOff: boolean }
  }
}
