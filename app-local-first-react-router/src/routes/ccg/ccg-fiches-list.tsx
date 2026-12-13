import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import dayjs from 'dayjs';
import { SegmentedControl } from '@codegouvfr/react-dsfr/SegmentedControl';
import { Pagination } from '@codegouvfr/react-dsfr/Pagination';
import { Tag } from '@codegouvfr/react-dsfr/Tag';
import { Button } from '@codegouvfr/react-dsfr/Button';
import useZustandStore from '@app/zustand/store';
import { loadData, useLoaderEffect } from '@app/utils/load-data';
import { useCcgFiches, type CcgFiche, type CcgFicheStatus } from '@app/utils/ccg-fiches';
import { getSaisonLabel, getSaisonStartYear, isDateInSaison } from '@app/utils/get-saison';
import { keepAvailableFilterValues } from '@app/utils/keep-available-filter-values';
import FilterSection from '@app/components/FilterSection';
import FichesEmptyState from '@app/components/FichesEmptyState';
import { CarcassesIcon, CommuneIcon } from '@app/components/CardTransmission';
import { ChasseIcon } from '@app/assets/svg/ChasseIcon';

// En mode test (Playwright) on baisse la pagination pour pouvoir la tester avec peu de fiches.
const ITEMS_PER_PAGE = import.meta.env.VITE_TEST_PLAYWRIGHT === 'true' ? 3 : 100;

const STATUS_OPTIONS: Array<CcgFicheStatus> = ['En cours', 'Collectées'];

const statusColors: Record<CcgFicheStatus, string> = {
  'En cours': 'bg-[#FFECBD] text-[#73603F]',
  Collectées: 'bg-[#E8EDFF] text-[#01008B]',
};

type ViewType = 'grid' | 'table';
type Entities = ReturnType<typeof useZustandStore.getState>['entities'];

// filtres et vue gardés dans le navigateur, comme pour la liste « Fiches »
function useStoredState<T>(key: string, initialValue: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved) return JSON.parse(saved) as T;
    } catch {
      // ignore
    }
    return initialValue;
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore
    }
  }, [key, value]);
  return [value, setValue] as const;
}

function formatCommune(commune: string | null | undefined) {
  return (
    commune
      ?.split(' ')
      .slice(1)
      .map((w) => w.toLocaleLowerCase())
      .join(' ') || 'À renseigner'
  );
}

// ex. ['2 Daim', '1 Sanglier'] : une ligne par espèce, une unité par carcasse ou lot déposé
function countByEspece(fiche: CcgFiche) {
  const counts: Record<string, number> = {};
  for (const { carcasse } of fiche.carcasses) {
    const espece = carcasse.espece ?? 'Espèce non renseignée';
    counts[espece] = (counts[espece] ?? 0) + 1;
  }
  return Object.entries(counts).map(([espece, count]) => `${count} ${espece}`);
}

function getCcgNames(fiche: CcgFiche, entities: Entities) {
  const names = fiche.carcasses.map((view) => entities[view.ccgId]?.nom_d_usage).filter(Boolean);
  return [...new Set(names)].join(', ');
}

function getPremierDetenteurId(fiche: CcgFiche) {
  return fiche.fei.premier_detenteur_entity_id || fiche.fei.premier_detenteur_user_id;
}

function toggle<T>(values: Array<T>, value: T) {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
}

function FilterBadge({ count }: { count: number }) {
  if (!count) return null;
  return <span className="rounded-full bg-blue-100 px-1.5 py-0.5 text-xs text-blue-800">{count}</span>;
}

function FilterCheckbox({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-gray-50">
      <input
        type="checkbox"
        checked={checked}
        className="checked:accent-action-high-blue-france h-4 w-4 shrink-0"
        onChange={onChange}
      />
      {children}
    </label>
  );
}

function StatusTag({ status }: { status: CcgFicheStatus }) {
  return (
    <Tag
      small
      className={`items-center rounded-[4px] font-semibold uppercase ${statusColors[status]}`}
    >
      {status}
    </Tag>
  );
}

// fiches dont des carcasses sont déposées dans les chambres froides (CCG) dont l'utilisateur est propriétaire
export default function CcgFichesList({ basePath }: { basePath: string }) {
  const entities = useZustandStore((state) => state.entities);
  const fiches = useCcgFiches();
  const [searchParams] = useSearchParams();
  const page = parseInt(searchParams.get('page') || '1');

  useLoaderEffect(() => {
    loadData('ccg-fiches-list');
  }, []);

  const [viewType, setViewType] = useStoredState<ViewType>('ccg-fiches-view-type', 'grid');
  const [filterStatuses, setFilterStatuses] = useStoredState<CcgFicheStatus[]>(
    'ccg-fiches-filter-statuses',
    []
  );
  const [savedFilterSaisons, setFilterSaisons] = useStoredState<number[]>('ccg-fiches-filter-saisons', []);
  const [filterDateFrom, setFilterDateFrom] = useStoredState('ccg-fiches-filter-date-from', '');
  const [filterDateTo, setFilterDateTo] = useStoredState('ccg-fiches-filter-date-to', '');
  const [savedFilterCCGs, setFilterCCGs] = useStoredState<string[]>('ccg-fiches-filter-ccgs', []);
  const [savedFilterPremierDetenteurs, setFilterPremierDetenteurs] = useStoredState<string[]>(
    'ccg-fiches-filter-premier-detenteurs',
    []
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  const saisonOptions = useMemo(() => {
    const years = new Set<number>();
    for (const fiche of fiches) {
      if (fiche.fei.date_mise_a_mort) years.add(getSaisonStartYear(fiche.fei.date_mise_a_mort));
    }
    return Array.from(years)
      .sort((a, b) => b - a)
      .map((year) => ({ year, label: getSaisonLabel(year) }));
  }, [fiches]);

  const ccgOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const fiche of fiches) {
      for (const { ccgId } of fiche.carcasses) {
        if (!map.has(ccgId)) map.set(ccgId, entities[ccgId]?.nom_d_usage || ccgId);
      }
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [fiches, entities]);

  const premierDetenteurOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const fiche of fiches) {
      const id = getPremierDetenteurId(fiche);
      const name = fiche.fei.premier_detenteur_name_cache;
      if (id && name && !map.has(id)) map.set(id, name);
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [fiches]);

  const filterSaisons = useMemo(
    () =>
      keepAvailableFilterValues(
        savedFilterSaisons,
        saisonOptions.map((option) => option.year)
      ),
    [savedFilterSaisons, saisonOptions]
  );
  const filterCCGs = useMemo(
    () =>
      keepAvailableFilterValues(
        savedFilterCCGs,
        ccgOptions.map((option) => option.id)
      ),
    [savedFilterCCGs, ccgOptions]
  );
  const filterPremierDetenteurs = useMemo(
    () =>
      keepAvailableFilterValues(
        savedFilterPremierDetenteurs,
        premierDetenteurOptions.map((option) => option.id)
      ),
    [savedFilterPremierDetenteurs, premierDetenteurOptions]
  );

  const filteredFiches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return fiches.filter((fiche) => {
      const { fei } = fiche;
      if (q) {
        const isIncluded =
          fei.numero.toLowerCase().includes(q) ||
          !!fei.commune_mise_a_mort?.toLowerCase().includes(q) ||
          !!fei.premier_detenteur_name_cache?.toLowerCase().includes(q) ||
          fiche.carcasses.some((view) => view.carcasse.numero_bracelet?.toLowerCase().includes(q));
        if (!isIncluded) return false;
      }
      if (filterStatuses.length && !filterStatuses.includes(fiche.status)) return false;
      if (filterSaisons.length) {
        if (!fei.date_mise_a_mort) return false;
        if (!filterSaisons.some((year) => isDateInSaison(fei.date_mise_a_mort!, year))) return false;
      }
      if (filterDateFrom || filterDateTo) {
        if (!fei.date_mise_a_mort) return false;
        const d = dayjs(fei.date_mise_a_mort).format('YYYY-MM-DD');
        if (filterDateFrom && d < filterDateFrom) return false;
        if (filterDateTo && d > filterDateTo) return false;
      }
      if (filterCCGs.length && !fiche.carcasses.some((view) => filterCCGs.includes(view.ccgId))) {
        return false;
      }
      if (
        filterPremierDetenteurs.length &&
        !filterPremierDetenteurs.includes(getPremierDetenteurId(fiche) ?? '')
      ) {
        return false;
      }
      return true;
    });
  }, [
    fiches,
    searchQuery,
    filterStatuses,
    filterSaisons,
    filterDateFrom,
    filterDateTo,
    filterCCGs,
    filterPremierDetenteurs,
  ]);

  const totalPages = Math.ceil(filteredFiches.length / ITEMS_PER_PAGE);
  const paginatedFiches = filteredFiches.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE);

  const activeFiltersCount =
    filterStatuses.length +
    filterSaisons.length +
    (filterDateFrom || filterDateTo ? 1 : 0) +
    filterCCGs.length +
    filterPremierDetenteurs.length;
  const hasActiveFilters = activeFiltersCount > 0 || searchQuery.trim().length > 0;

  const clearAllFilters = () => {
    setFilterStatuses([]);
    setFilterSaisons([]);
    setFilterDateFrom('');
    setFilterDateTo('');
    setFilterCCGs([]);
    setFilterPremierDetenteurs([]);
    setSearchQuery('');
  };

  const counter = `${filteredFiches.length} fiche${filteredFiches.length > 1 ? 's' : ''}`;

  const sidebarContent = (
    <>
      {/* Recherche */}
      <div className="relative">
        <span
          className="fr-icon--sm fr-icon-search-line absolute top-1/2 left-3 -translate-y-1/2 text-gray-400"
          aria-hidden="true"
        />
        <input
          type="search"
          placeholder="Rechercher une fiche, un marquage..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full rounded border border-gray-300 py-2 pr-3 pl-10 text-sm transition-colors outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
        />
      </div>

      {/* Compteur */}
      <div className="mt-2 flex items-center justify-between border-b border-gray-200 pb-3">
        <span className="text-sm font-medium text-gray-600">{counter}</span>
        {hasActiveFilters && (
          <button
            className="text-action-high-blue-france text-xs underline"
            onClick={clearAllFilters}
          >
            Réinitialiser
          </button>
        )}
      </div>

      <FilterSection
        title="Statut"
        badge={<FilterBadge count={filterStatuses.length} />}
      >
        <div className="flex flex-col gap-1.5">
          {STATUS_OPTIONS.map((status) => (
            <FilterCheckbox
              key={status}
              checked={filterStatuses.includes(status)}
              onChange={() => setFilterStatuses(toggle(filterStatuses, status))}
            >
              <span
                className={`inline-block rounded px-2 py-0.5 text-xs font-semibold uppercase ${statusColors[status]}`}
              >
                {status}
              </span>
            </FilterCheckbox>
          ))}
        </div>
      </FilterSection>

      {saisonOptions.length > 0 && (
        <FilterSection
          title="Saison"
          badge={<FilterBadge count={filterSaisons.length} />}
        >
          <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
            {saisonOptions.map((option) => (
              <FilterCheckbox
                key={option.year}
                checked={filterSaisons.includes(option.year)}
                onChange={() => setFilterSaisons(toggle(filterSaisons, option.year))}
              >
                <span className="truncate text-sm">{option.label}</span>
              </FilterCheckbox>
            ))}
          </div>
        </FilterSection>
      )}

      <FilterSection
        title="Date de mise à mort"
        badge={<FilterBadge count={filterDateFrom || filterDateTo ? 1 : 0} />}
      >
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-gray-700">Du</span>
            <input
              type="date"
              value={filterDateFrom}
              max={filterDateTo || undefined}
              onChange={(e) => setFilterDateFrom(e.target.value)}
              className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm transition-colors outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-gray-700">Au</span>
            <input
              type="date"
              value={filterDateTo}
              min={filterDateFrom || undefined}
              onChange={(e) => setFilterDateTo(e.target.value)}
              className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm transition-colors outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            />
          </label>
        </div>
      </FilterSection>

      {ccgOptions.length > 1 && (
        <FilterSection
          title="Chambre froide"
          badge={<FilterBadge count={filterCCGs.length} />}
        >
          <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
            {ccgOptions.map((option) => (
              <FilterCheckbox
                key={option.id}
                checked={filterCCGs.includes(option.id)}
                onChange={() => setFilterCCGs(toggle(filterCCGs, option.id))}
              >
                <span className="truncate text-sm">{option.name}</span>
              </FilterCheckbox>
            ))}
          </div>
        </FilterSection>
      )}

      {premierDetenteurOptions.length > 1 && (
        <FilterSection
          title="Premier détenteur"
          badge={<FilterBadge count={filterPremierDetenteurs.length} />}
        >
          <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
            {premierDetenteurOptions.map((option) => (
              <FilterCheckbox
                key={option.id}
                checked={filterPremierDetenteurs.includes(option.id)}
                onChange={() => setFilterPremierDetenteurs(toggle(filterPremierDetenteurs, option.id))}
              >
                <span className="truncate text-sm">{option.name}</span>
              </FilterCheckbox>
            ))}
          </div>
        </FilterSection>
      )}
    </>
  );

  return (
    <div className="relative">
      <title>
        Chambres froides | Zacharie | Ministère de l'Agriculture et de la Souveraineté Alimentaire
      </title>

      {/* Mobile : bouton filtres sticky */}
      <div className="fr-background-alt--blue-france sticky top-0 z-30 flex items-center justify-between px-4 py-2 md:hidden">
        <span className="text-sm font-medium">{counter}</span>
        <div className="flex gap-2">
          <button
            type="button"
            aria-label={viewType === 'grid' ? 'Afficher en table' : 'Afficher en grille'}
            title={viewType === 'grid' ? 'Afficher en table' : 'Afficher en grille'}
            className="flex w-10 items-center justify-center rounded border border-gray-300 bg-white text-gray-700 transition-colors hover:bg-gray-50"
            onClick={() => setViewType(viewType === 'grid' ? 'table' : 'grid')}
          >
            <span
              className={`fr-icon--sm ${viewType === 'grid' ? 'ri-table-line' : 'ri-grid-line'}`}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            aria-label="Filtres"
            className="relative flex h-10 items-center gap-1 rounded border border-gray-300 bg-white px-2 text-sm text-gray-700 transition-colors hover:bg-gray-50"
            onClick={() => setShowMobileFilters(!showMobileFilters)}
          >
            <span
              className="fr-icon--sm ri-filter-3-line"
              aria-hidden="true"
            />
            <span>Filtres</span>
            {activeFiltersCount > 0 && (
              <span className="bg-action-high-blue-france ml-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold text-white">
                {activeFiltersCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Mobile : panneau filtres */}
      {showMobileFilters && (
        <div className="fixed inset-0 z-[800] md:hidden">
          <div
            className="absolute inset-0 bg-black/30"
            onClick={() => setShowMobileFilters(false)}
          />
          <div className="absolute top-0 right-0 bottom-0 w-80 overflow-y-auto bg-white p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold">Filtres</h2>
              <button
                className="text-action-high-blue-france text-sm underline"
                onClick={() => setShowMobileFilters(false)}
              >
                Fermer
              </button>
            </div>
            {sidebarContent}
          </div>
        </div>
      )}

      <div className="flex">
        {/* Sidebar gauche - desktop, collée au bord */}
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 overflow-y-auto border-r border-gray-200 bg-white p-4 md:block">
          {sidebarContent}
        </aside>

        <div className="mx-auto max-w-5xl min-w-0 flex-1 px-4 pt-4 md:px-6">
          {filteredFiches.length > 0 && (
            <div className="hidden w-full flex-wrap items-center justify-end gap-3 py-4 md:flex">
              <SegmentedControl
                hideLegend
                className="bg-white"
                segments={[
                  {
                    label: 'Grille',
                    iconId: 'ri-grid-line',
                    nativeInputProps: {
                      checked: viewType === 'grid',
                      onChange: () => setViewType('grid'),
                      name: 'view-type',
                      value: 'grid',
                    },
                  },
                  {
                    label: 'Table',
                    iconId: 'ri-table-line',
                    nativeInputProps: {
                      checked: viewType === 'table',
                      onChange: () => setViewType('table'),
                      name: 'view-type',
                      value: 'table',
                    },
                  },
                ]}
              />
            </div>
          )}
          {paginatedFiches.length === 0 ? (
            hasActiveFilters ? (
              <FichesEmptyState
                iconId="fr-icon-search-line"
                title="Aucune fiche ne correspond à vos filtres"
                description="Modifiez ou réinitialisez vos filtres pour retrouver vos fiches."
                action={
                  <Button
                    priority="secondary"
                    iconId="fr-icon-refresh-line"
                    onClick={clearAllFilters}
                  >
                    Réinitialiser les filtres
                  </Button>
                }
              />
            ) : (
              <FichesEmptyState
                title="Pas encore de fiches dans vos chambres froides"
                description="Les fiches apparaîtront ici dès que des carcasses seront déposées dans vos chambres froides."
              />
            )
          ) : viewType === 'table' ? (
            <CcgFichesTable
              fiches={paginatedFiches}
              basePath={basePath}
            />
          ) : (
            <div className="grid w-full grid-cols-1 gap-4 justify-self-end sm:grid-cols-2 lg:grid-cols-3">
              {paginatedFiches.map((fiche) => (
                <CcgFicheCard
                  key={fiche.fei.numero}
                  fiche={fiche}
                  basePath={basePath}
                />
              ))}
            </div>
          )}
          {totalPages > 1 && (
            <div className="mt-4 flex justify-center">
              <Pagination
                count={totalPages}
                defaultPage={page}
                getPageLinkProps={(pageNumber) => ({
                  to: `${basePath}?page=${pageNumber}`,
                })}
              />
            </div>
          )}
          <div className="my-4">
            <a
              className="fr-link fr-icon-arrow-up-fill fr-link--icon-left"
              href="#top"
            >
              Haut de page
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

function CcgFicheCard({ fiche, basePath }: { fiche: CcgFiche; basePath: string }) {
  const entities = useZustandStore((state) => state.entities);
  const { fei, status } = fiche;
  return (
    <div className="relative w-full max-w-96 rounded-sm border border-gray-200 bg-white">
      <Link
        to={`${basePath}/${fei.numero}`}
        className={[
          'hover:bg-active-tint! flex size-full shrink-0 flex-col gap-y-2.5 bg-none p-5 no-underline! hover:no-underline!',
          status === 'Collectées' ? 'border-action-high-blue-france border-l-3' : '',
        ].join(' ')}
      >
        {/* numéro de fiche invisible mais sélectionnable, comme sur la carte des fiches */}
        <div className="absolute top-0 right-0 text-transparent selection:text-gray-200">{fei.numero}</div>
        <div className="flex flex-row flex-wrap gap-2">
          <StatusTag status={status} />
        </div>
        <div className="text-xl font-bold">
          {dayjs(fei.date_mise_a_mort || fei.created_at).format('DD/MM/YYYY')}
        </div>
        <div className="flex flex-row gap-x-2">
          <div className="flex shrink basis-1/2 flex-col gap-y-1">
            <CommuneIcon />
            <p className="line-clamp-2 text-sm text-black">{formatCommune(fei.commune_mise_a_mort)}</p>
          </div>
          <div className="flex shrink basis-1/2 flex-col gap-y-1">
            <ChasseIcon />
            <p className="line-clamp-2 text-sm text-black">
              {fei.premier_detenteur_name_cache || 'À renseigner'}
            </p>
          </div>
        </div>
        <div className="flex flex-row gap-x-2">
          <div className="flex shrink basis-1/2 flex-col gap-y-1">
            <CarcassesIcon />
            <div>
              {countByEspece(fiche).map((line) => (
                <p
                  className="m-0 line-clamp-1 text-xl text-neutral-700"
                  key={line}
                >
                  {line}
                </p>
              ))}
            </div>
          </div>
          <div className="flex shrink basis-1/2 flex-col gap-y-1">
            <span
              className="fr-icon--sm ri-snowflake-line leading-none"
              aria-hidden="true"
            />
            <p className="line-clamp-2 text-sm text-black">{getCcgNames(fiche, entities)}</p>
          </div>
        </div>
      </Link>
    </div>
  );
}

function CcgFichesTable({ fiches, basePath }: { fiches: Array<CcgFiche>; basePath: string }) {
  const navigate = useNavigate();
  const entities = useZustandStore((state) => state.entities);
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse bg-white">
        <thead>
          <tr className="border-b-2 border-gray-300">
            <th className="px-4 py-3 text-left text-sm font-semibold">Fiche</th>
            <th className="px-4 py-3 text-left text-sm font-semibold">Statut</th>
            <th className="px-4 py-3 text-left text-sm font-semibold">Localisation</th>
            <th className="px-4 py-3 text-left text-sm font-semibold">Chambre froide</th>
            <th className="px-4 py-3 text-left text-sm font-semibold">Carcasses</th>
          </tr>
        </thead>
        <tbody>
          {fiches.map((fiche) => {
            const { fei, status } = fiche;
            return (
              <tr
                key={fei.numero}
                className="cursor-pointer border-b border-gray-200 hover:bg-gray-50"
                onClick={() => navigate(`${basePath}/${fei.numero}`)}
              >
                <td className="px-4 py-3">
                  <Link
                    to={`${basePath}/${fei.numero}`}
                    className="flex flex-col gap-1 bg-none! no-underline!"
                  >
                    <span className="text-action-high-blue-france text-lg font-semibold">
                      {dayjs(fei.date_mise_a_mort || fei.created_at).format('DD/MM/YYYY')}
                    </span>
                    <span className="text-sm">{fei.numero}</span>
                  </Link>
                </td>
                <td className="px-4 py-3">
                  <StatusTag status={status} />
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-col gap-1 text-sm">
                    <span>{formatCommune(fei.commune_mise_a_mort)}</span>
                    <span className="text-gray-600">
                      {fei.premier_detenteur_name_cache || 'À renseigner'}
                    </span>
                  </div>
                </td>
                <td className="px-4 py-3 text-sm">{getCcgNames(fiche, entities)}</td>
                <td className="px-4 py-3">
                  {countByEspece(fiche).map((line) => (
                    <p
                      className="m-0 text-sm"
                      key={line}
                    >
                      {line}
                    </p>
                  ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
