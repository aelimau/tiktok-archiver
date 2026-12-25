import React from "react";
import Button from "../ui/Button";
import Icon from "../ui/Icon";

const MEDIA_TYPES = ["", "video", "slideshow", "image", "gallery", "audio"];
const DENSITIES = ["dense", "compact", "wide"];
const capitalize = (value) => (value ? value[0].toUpperCase() + value.slice(1) : "All");
export const ALL_MEDIA_TYPE_OPTIONS = MEDIA_TYPES.map((value) => ({ value, label: capitalize(value) }));
export const PROFILE_MEDIA_TYPE_OPTIONS = [
  { value: "", label: "All" },
  { value: "video", label: "Videos" },
  { value: "slideshow", label: "Photos" },
];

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
  const randomAction = selectedType && selectedType !== "video"
    ? `Open a random ${selectedType}`
    : "Play a random video from the archive";

  return (
    <section className="archive-controls" aria-label="Archive controls">
      <div className="archive-toolbar">
        <label className="archive-search">
          <Icon name="search" size={20} />
          <input
            className="text-input search-input"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search captions, titles, and profiles"
            aria-label="Search archive"
          />
        </label>
        <Button
          variant="tonal"
          className="random-btn"
          icon="shuffle"
          onClick={onRandom}
          disabled={randomLoading}
          loading={randomLoading}
          aria-busy={randomLoading}
          aria-label={randomAction}
          title={randomAction}
        >
          <span className="random-btn-label">{randomLoading ? "Finding…" : "Random"}</span>
        </Button>
        <Button
          variant={filtersOpen ? "tonal" : "outlined"}
          className={`archive-filter-toggle ${filtersOpen ? "active" : ""}`}
          icon="tune"
          onClick={() => setFiltersOpen((open) => !open)}
          aria-expanded={filtersOpen}
          aria-controls="archive-advanced-filters"
        >
          <span>Filters</span>
          {filterCount > 0 ? <span className="filter-count">{filterCount}</span> : null}
        </Button>
      </div>

      <div className="archive-quickbar">
        <div role="group" className="segmented-control media-type-filter" aria-label="Media type">
          {mediaTypes.map(({ value, label }) => (
            <button key={value || "all"} type="button" className={selectedType === value ? "active" : ""} onClick={() => setSelectedType(value)} aria-pressed={selectedType === value}>
              {label}
            </button>
          ))}
        </div>
        <div role="group" className="segmented-control density-control" aria-label="Grid density">
          {DENSITIES.map((mode) => (
            <button key={mode} type="button" className={density === mode ? "active" : ""} onClick={() => setDensity(mode)} aria-pressed={density === mode}>
              {({ dense: "Small", compact: "Medium", wide: "Large" })[mode]}
            </button>
          ))}
        </div>
      </div>

      <div id="archive-advanced-filters" className={`archive-filters ${filtersOpen ? "open" : ""}`} hidden={!filtersOpen}>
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
          <Button type="button" variant="text" className="clear-filter-btn" onClick={clearFilters} disabled={filterCount === 0 && !search && sort === "upload_date" && direction === "desc"}>
            Reset filters
          </Button>
        </div>

        {channels.length > 0 ? (
          <div className="profile-filter-group">
            <span>Profiles</span>
            <div role="group" className="profile-filter" aria-label="Profile filters">
              {channels.map((channel) => (
                <button
                  key={channel.id}
                  type="button"
                  className={selectedChannels.includes(channel.id) ? "active" : ""}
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
