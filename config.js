// The restaurant's own Google Cloud project (kanibar-invoices): its web OAuth client (origin
// https://dror1levy.github.io) and its server functions (cloud/). A client ID is public by design.
export const CONFIG = {
  clientId: '1087050787304-s36jl1bu8hsvup8cvdut04s0l594r5o3.apps.googleusercontent.com',
  linkFetcher: 'https://fetch-invoice-link-zcxxh5ctda-zf.a.run.app',
  reader: 'https://read-invoice-zcxxh5ctda-zf.a.run.app',
  expectedEmail: 'info.kanibar@gmail.com',
  // The employees' app's server (cloud/staff/, function "staff").
  staff: 'https://me-west1-kanibar-invoices.cloudfunctions.net/staff',
};
