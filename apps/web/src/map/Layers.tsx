import { Icon } from '../components/icons';
import { Chips, Popover } from '../components/ui';
import type { Basemap } from '../simple/case';
import { OverlayPicker } from '../simple/RealPlace';
import { useStill } from '../store';
import { useUi } from '../store-extra';

/** What lies under the plan: map or photo, survey overlay, white-paper drawing. */
export function Layers() {
  const { caseData, updateCase } = useStill();
  const { sketch, setSketch } = useUi();
  return (
    <Popover button={<Icon name="layers" />} label="Podkład i warstwy" className="layers" testId="layers">
      {() => (
        <div className="stack">
          <div className="field">
            <span>Podkład</span>
            <Chips<Basemap>
              testId="basemap"
              value={caseData.basemap}
              onChange={(b) => updateCase((c) => void (c.basemap = b))}
              options={[
                ['osm', 'Mapa'],
                ['ortho', 'Zdjęcie lotnicze', 'Ortofotomapa z Geoportalu (Polska), najdokładniejsza do obrysowania jezdni'],
                ['satellite', 'Satelita'],
                ['schema', 'Schemat skrzyżowania', 'Bez internetu: typowe skrzyżowanie dwóch jezdni 7 m'],
                ['none', 'Siatka'],
              ]}
            />
          </div>
          <OverlayPicker />
          <label className="check">
            <input type="checkbox" checked={sketch} onChange={(e) => setSketch(e.target.checked)} /> Szkic na białym tle
          </label>
        </div>
      )}
    </Popover>
  );
}
