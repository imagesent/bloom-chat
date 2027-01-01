type TropasMarkProps = {
  small?: boolean
  className?: string
}

function TropasMark({ small = false, className = '' }: TropasMarkProps) {
  const markClass = `tropas-mark${small ? ' tropas-mark-small' : ''}${className ? ` ${className}` : ''}`

  return (
    <span className={markClass} aria-hidden="true">
      <svg viewBox="0 0 48 48" focusable="false">
        <rect x="1" y="1" width="46" height="46" rx="15" fill="var(--accent)" />
        <path
          d="M14 10h20a6 6 0 0 1 6 6v13a6 6 0 0 1-6 6h-6l-9 7v-7h-5a6 6 0 0 1-6-6V16a6 6 0 0 1 6-6Z"
          fill="var(--accent-contrast)"
        />
        <path d="M16 16.5h16V21h-5.75v11.5h-4.5V21H16z" fill="var(--accent)" />
      </svg>
    </span>
  )
}

export default TropasMark
