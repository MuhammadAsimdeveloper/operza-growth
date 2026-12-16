export interface CopilotStreamEvent {
  type: string;
  [key: string]: unknown;
}
export function extractSseEvents(buffer?: string, flush?: boolean): {
  events: CopilotStreamEvent[];
  remainder: string;
};
