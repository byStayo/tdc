"use client";

import { lazy } from "react";

// Start just the requested section in parallel with the verified edition.
const loadDailyReadings = () => import("./DailyReadings");
const loadEventsSection = () => import("./EventsSection");
const loadRatesSection = () => import("./RatesSection");
const loadPositioningSection = () => import("./PositioningSection");
const loadEarningsSection = () => import("./EarningsSection");
const loadPricesSection = () => import("./PricesSection");
const loadRetailSection = () => import("./RetailSection");
const loadOutlookSection = () => import("./OutlookSection");
const loadFundFlows = () => import("./FundFlowSections");

export const sectionLoaders = {
  "01": loadDailyReadings,
  "02": loadEventsSection,
  "03": loadRatesSection,
  "04": loadFundFlows,
  "05": loadPositioningSection,
  "06": loadEarningsSection,
  "07": loadPricesSection,
  "08": loadRetailSection,
  "09": loadOutlookSection,
};

export const DailyReadings = lazy(loadDailyReadings);
export const EventsSection = lazy(loadEventsSection);
export const RatesSection = lazy(loadRatesSection);
export const PositioningSection = lazy(loadPositioningSection);
export const EarningsSection = lazy(loadEarningsSection);
export const PricesSection = lazy(loadPricesSection);
export const RetailSection = lazy(loadRetailSection);
export const OutlookSection = lazy(loadOutlookSection);
export const OffExchangeActivity = lazy(() => loadFundFlows().then(m=>({default:m.OffExchangeActivity})));
export const EtfFlows = lazy(() => loadFundFlows().then(m=>({default:m.EtfFlows})));
export const EtfOrderActivity = lazy(() => loadFundFlows().then(m=>({default:m.EtfOrderActivity})));
