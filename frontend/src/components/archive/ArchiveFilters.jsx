import React from 'react';

const MEDIA_TYPES = ['', 'video', 'slideshow', 'image', 'gallery', 'audio'];
const DENSITIES = ['dense', 'compact', 'wide'];
const capitalize = (value) => (value ? value[0].toUpperCase() + value.slice(1) : 'All');
export const ALL_MEDIA_TYPE_OPTIONS = MEDIA_TYPES.map((value) => ({ value, label: capitalize(value) }));
// Profile tabs show videos and photos (slideshows) only.
export const PROFILE_MEDIA_TYPE_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'video', label: 'Videos' },
  { value: 'slideshow', label: 'Photos' },
];

function FilterIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </svg>
  );
}

function ShuffleIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.8-1.1 2-1.7 3.3-1.7H22" />
      <path d="m18 2 4 4-4 4" />
      <path d="M2 6h1.9c1.5 0 2.9.7 3.7 1.9" />
      <path d="M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8" />
      <path d="m18 14 4 4-4 4" />
    </svg>
  );
}

export default function ArchiveFilters({
  search,
  setSearch,
  filtersOpen,
  setFiltersOpen,
  selectedType,
  setSelectedType,
  mediaTypes = ALL_MEDIA_TYPE_OPTIONS,
  selectedChannels,
  toggleChannel,
  channels,
  sort,
  setSort,
  direction,
  setDirection,
  limit,
  setLimit,
  missingThumbnail,
  setMissingThumbnail,
  dateFrom,
  setDateFrom,
  dateTo,
  setDateTo,
  density,
  setDensity,
  clearFilters,
  onRandom,
  randomLoading,
}) {
  const filterCount = [
    selectedType,
    selectedChannels.length > 0,
    dateFrom,
    dateTo,
    missingThumbnail,
  ].filter(Boolean).length;
  const randomAction = selectedType && selectedType !== 'video'
    ? `Open a random ${selectedType}`
    : 'Play a random video from the archive';

  return (
    <section className="archive-controls" aria-label="Archive controls">
      <div className="archive-toolbar">
        <label className="archive-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
          <input
            className="text-input search-input"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search captions, titles, and profiles"
            aria-label="Search archive"
          />
        </label>
        <button
          type="button"
          className="btn btn-secondary random-btn"
          onClick={onRandom}
          disabled={randomLoading}
          aria-busy={randomLoading}
          aria-label={randomAction}
          title={randomAction}
        >
          <ShuffleIcon />
          <span className="random-btn-label">{randomLoading ? 'Finding…' : 'Random'}</span>
        </button>
        <button
          type="button"
          className={`btn btn-secondary archive-filter-toggle ${filtersOpen ? 'active' : ''}`}
          onClick={() => setFiltersOpen((open) => !open)}
          aria-expanded={filtersOpen}
          aria-controls="archive-advanced-filters"
        >
          <FilterIcon />
          <span>Filters</span>
          {filterCount > 0 ? <span className="filter-count">{filterCount}</span> : null}
        </button>
      </div>

      <div className="archive-quickbar">
        <div role="group" className="segmented-control media-type-filter" aria-label="Media type">
          {mediaTypes.map(({ value, label }) => (
            <button key={value || 'all'} type="button" className={selectedType === value ? 'active' : ''} onClick={() => setSelectedType(value)} aria-pressed={selectedType === value}>
              {label}
            </button>
          ))}
        </div>
        <div role="group" className="segmented-control density-control" aria-label="Grid density">
          {DENSITIES.map((mode) => (
            <button key={({ dense: 'Small', compact: 'Medium', wide: 'Large' })[mode]} type="button" className={density === mode ? 'active' : ''} onClick={() => setDensity(mode)} aria-pressed={density === mode}>
              {({ dense: 'Small', compact: 'Medium', wide: 'Large' })[mode]}
            </button>
          ))}
        </div>
      </div>

      <div id="archive-advanced-filters" className={`archive-filters ${filtersOpen ? 'open' : ''}`} hidden={!filtersOpen}>
        <div className="filter-dock">
          <label className="filter-field">
            <span>Sort by</span>
            <select className="select-input" value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="upload_date">Upload date</option>
              <option value="downloaded_at">Download date</option>
              <option value="profile">Profile</option>
              <option value="type">Type</option>
              <option value="title">Title</option>
            </select>
          </label>
          <label className="filter-field">
            <span>Order</span>
            <select className="select-input" value={direction} onChange={(event) => setDirection(event.target.value)}>
              <option value="desc">Newest first</option>
              <option value="asc">Oldest first</option>
            </select>
          </label>
          <label className="filter-field">
            <span>Page size</span>
            <select className="select-input" value={limit} onChange={(event) => setLimit(Number(event.target.value))}>
              {[24, 36, 60, 100].map((value) => <option key={value} value={value}>{value} items</option>)}
            </select>
          </label>
          <label className="filter-field">
            <span>From date</span>
            <input className="date-input" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
          </label>
          <label className="filter-field">
            <span>To date</span>
            <input className="date-input" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
          </label>
          <label className="check-pill thumbnail-filter">
            <input type="checkbox" checked={missingThumbnail} onChange={(event) => setMissingThumbnail(event.target.checked)} />
            Missing thumbnail
          </label>
          <button type="button" className="btn btn-secondary clear-filter-btn" onClick={clearFilters} disabled={filterCount === 0 && !search && sort === 'upload_date' && direction === 'desc'}>Reset filters</button>
        </div>

        {channels.length > 0 ? (
          <div className="profile-filter-group">
            <span>Profiles</span>
            <div role="group" className="profile-filter" aria-label="Profile filters">
              {channels.map((channel) => (
                <button
                  key={channel.id}
                  type="button"
                  className={selectedChannels.includes(channel.id) ? 'active' : ''}
                  onClick={() => toggleChannel(channel.id)}
                  aria-pressed={selectedChannels.includes(channel.id)}
                >
                  @{channel.username}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
