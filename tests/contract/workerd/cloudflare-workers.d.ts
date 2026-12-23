// The one name the worker takes from workerd. No dependency ships its types here.
declare module "cloudflare:workers" {
  export class DurableObject {
    fetch(request: Request): Promise<Response>;
  }
}
