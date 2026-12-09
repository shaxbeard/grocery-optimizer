import { CATEGORIES } from './api'

export default function CategoryFilters({ value, onChange }) {
  return (
    <div className="filters" role="group" aria-label="Category filter">
      {['all', ...CATEGORIES].map((category) => (
        <button key={category} type="button" className={value === category ? 'chip active' : 'chip'}
          aria-pressed={value === category} onClick={() => onChange(category)}>
          {category}
        </button>
      ))}
    </div>
  )
}
