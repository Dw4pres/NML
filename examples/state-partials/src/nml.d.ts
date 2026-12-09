declare module "*.nml" {
  export const html: string;
  export function render(context?: Record<string, unknown>): Promise<string>;
  export default render;
}
