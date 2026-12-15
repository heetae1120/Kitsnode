// Shared by the private evidence processor and the static report.
export const model = {
  version: 'KITS-MARKET-2.0',
  weights: {demand: 20, competition: 20, brand: 20, review: 20, price: 20},
  grades: {S: 90, A: 75, B: 60, C: 40, D: 0},
  minPeers: 20,
  demandBand: [0.5, 2],
  products: 40,
  coverage: 0.8,
  brandDensityWeight: 0.5,
  concentrationRisk: 0.7,
  representatives: 10,
  minReviews: 8,
  minAds: 3,
  premiumPenalty: 200,
};
