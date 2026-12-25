declare module "zipcodes/lib/codes" {
  type Place = { zip: string; latitude: number; longitude: number; city: string; state: string };
  const data: { codes: Record<string, Place> };
  export default data;
}
