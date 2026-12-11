// Synthetic documents in ENTSO-E IEC-CIM format (structure as returned by web-api.tp.entsoe.eu).
import { zipSync, strToU8 } from '../vendor/fflate.js';

const pts = (vals, key = 'quantity') => vals.map((v, i) => v === null ? '' : `<Point><position>${i + 1}</position><${key}>${v}</${key}></Point>`).join('');

export function genDoc() {
  return `<?xml version="1.0" encoding="utf-8"?>
<GL_MarketDocument xmlns="urn:iec62325.351:tc57wg16:451-6:generationloaddocument:3:0">
  <mRID>abc</mRID><type>A75</type><process.processType>A16</process.processType>
  <time_Period.timeInterval><start>2024-01-01T23:00Z</start><end>2024-01-02T01:00Z</end></time_Period.timeInterval>
  <TimeSeries>
    <mRID>1</mRID><businessType>A01</businessType><objectAggregation>A08</objectAggregation>
    <inBiddingZone_Domain.mRID codingScheme="A01">10Y1001A1001A82H</inBiddingZone_Domain.mRID>
    <quantity_Measure_Unit.name>MAW</quantity_Measure_Unit.name><curveType>A01</curveType>
    <MktPSRType><psrType>B04</psrType></MktPSRType>
    <Period><timeInterval><start>2024-01-01T23:00Z</start><end>2024-01-02T01:00Z</end></timeInterval><resolution>PT15M</resolution>
      ${pts([1000, 1010, 1020, 1030, 1040, 1050, 1060, 1070])}
    </Period>
  </TimeSeries>
  <TimeSeries>
    <mRID>2</mRID><businessType>A01</businessType><objectAggregation>A08</objectAggregation>
    <inBiddingZone_Domain.mRID codingScheme="A01">10Y1001A1001A82H</inBiddingZone_Domain.mRID>
    <quantity_Measure_Unit.name>MAW</quantity_Measure_Unit.name><curveType>A03</curveType>
    <MktPSRType><psrType>B19</psrType></MktPSRType>
    <Period><timeInterval><start>2024-01-01T23:00Z</start><end>2024-01-02T01:00Z</end></timeInterval><resolution>PT15M</resolution>
      <Point><position>1</position><quantity>500</quantity></Point>
      <Point><position>5</position><quantity>800</quantity></Point>
    </Period>
  </TimeSeries>
  <TimeSeries>
    <mRID>3</mRID><businessType>A01</businessType><objectAggregation>A08</objectAggregation>
    <outBiddingZone_Domain.mRID codingScheme="A01">10Y1001A1001A82H</outBiddingZone_Domain.mRID>
    <quantity_Measure_Unit.name>MAW</quantity_Measure_Unit.name><curveType>A01</curveType>
    <MktPSRType><psrType>B10</psrType></MktPSRType>
    <Period><timeInterval><start>2024-01-01T23:00Z</start><end>2024-01-02T01:00Z</end></timeInterval><resolution>PT60M</resolution>
      ${pts([200, 300])}
    </Period>
  </TimeSeries>
</GL_MarketDocument>`;
}

export function priceDoc() {
  // one hourly and one 15-minute series for the same day after 1 Oct 2025: 15-min must win
  return `<?xml version="1.0" encoding="UTF-8"?>
<Publication_MarketDocument xmlns="urn:iec62325.351:tc57wg16:451-3:publicationdocument:7:3">
  <TimeSeries><mRID>1</mRID><currency_Unit.name>EUR</currency_Unit.name><price_Measure_Unit.name>MWH</price_Measure_Unit.name><curveType>A03</curveType>
    <Period><timeInterval><start>2025-10-14T22:00Z</start><end>2025-10-15T00:00Z</end></timeInterval><resolution>PT60M</resolution>
      ${pts([50, 60], 'price.amount')}
    </Period></TimeSeries>
  <TimeSeries><mRID>2</mRID><currency_Unit.name>EUR</currency_Unit.name><price_Measure_Unit.name>MWH</price_Measure_Unit.name><curveType>A03</curveType>
    <Period><timeInterval><start>2025-10-14T22:00Z</start><end>2025-10-15T00:00Z</end></timeInterval><resolution>PT15M</resolution>
      <Point><position>1</position><price.amount>40</price.amount></Point>
      <Point><position>2</position><price.amount>-5.5</price.amount></Point>
      <Point><position>4</position><price.amount>45</price.amount></Point>
      <Point><position>5</position><price.amount>70</price.amount></Point>
    </Period></TimeSeries>
</Publication_MarketDocument>`;
}

export function capDoc() {
  return `<?xml version="1.0"?><GL_MarketDocument>
  <TimeSeries><mRID>1</mRID><inBiddingZone_Domain.mRID>X</inBiddingZone_Domain.mRID><quantity_Measure_Unit.name>MAW</quantity_Measure_Unit.name><curveType>A01</curveType>
   <MktPSRType><psrType>B19</psrType></MktPSRType>
   <Period><timeInterval><start>2023-12-31T23:00Z</start><end>2024-12-31T23:00Z</end></timeInterval><resolution>P1Y</resolution>
   <Point><position>1</position><quantity>4000</quantity></Point></Period></TimeSeries></GL_MarketDocument>`;
}

export function noDataDoc() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Acknowledgement_MarketDocument xmlns="urn:iec62325.351:tc57wg16:451-1:acknowledgementdocument:7:0">
  <mRID>x</mRID><createdDateTime>2024-01-01T00:00:00Z</createdDateTime>
  <Reason><code>999</code><text>No matching data found for Data item ENERGY_PRICES [12.1.D] (10YXX) and interval 2024-01-01T00:00:00.000Z/2024-01-02T00:00:00.000Z.</text></Reason>
</Acknowledgement_MarketDocument>`;
}

export function imbZip() {
  const xml = `<?xml version="1.0"?><Balancing_MarketDocument>
  <TimeSeries><mRID>1</mRID><currency_Unit.name>EUR</currency_Unit.name><curveType>A01</curveType>
   <Period><timeInterval><start>2024-01-01T23:00Z</start><end>2024-01-02T00:00Z</end></timeInterval><resolution>PT15M</resolution>
    <Point><position>1</position><imbalance_Price.amount>100</imbalance_Price.amount><imbalance_Price.category>A04</imbalance_Price.category><imbalance_Price.amount>120</imbalance_Price.amount><imbalance_Price.category>A05</imbalance_Price.category></Point>
    <Point><position>2</position><imbalance_Price.amount>90</imbalance_Price.amount><imbalance_Price.category>A04</imbalance_Price.category><imbalance_Price.amount>95</imbalance_Price.amount><imbalance_Price.category>A05</imbalance_Price.category></Point>
   </Period></TimeSeries></Balancing_MarketDocument>`;
  return zipSync({ 'a.xml': strToU8(xml) });
}
