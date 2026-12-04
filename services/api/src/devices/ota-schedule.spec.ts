import { inMaintenancePeriod } from './ota-schedule';
describe('daily UTC maintenance', () => {
  const inside = (time: string) => inMaintenancePeriod(new Date('2026-12-04T'+time+'Z'), 23*60+45, 60, 15);
  it('handles midnight and reserves the full maintenance interval', () => {
    expect(inside('23:44:59')).toBe(false);
    expect(inside('23:45:00')).toBe(true);
    expect(inside('00:30:00')).toBe(true);
    expect(inside('00:30:01')).toBe(false);
    expect(inside('00:45:00')).toBe(false);
  });
});
