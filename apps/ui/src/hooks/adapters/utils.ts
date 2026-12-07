export interface IpcListener {
  on: (eventName: string, func: (...args: unknown[]) => void) => () => void;
}
