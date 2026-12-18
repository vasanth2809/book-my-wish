export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <span
      className="brand-mark"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 40 40" width={size} height={size} fill="none">
        <path
          d="M4 9.5C4 7.567 5.567 6 7.5 6H32.5C34.433 6 36 7.567 36 9.5V15.2C33.35 15.2 31.2 17.35 31.2 20C31.2 22.65 33.35 24.8 36 24.8V30.5C36 32.433 34.433 34 32.5 34H7.5C5.567 34 4 32.433 4 30.5V24.8C6.65 24.8 8.8 22.65 8.8 20C8.8 17.35 6.65 15.2 4 15.2V9.5Z"
          fill="#C1FF49"
          stroke="#FAF8EF"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path
          d="M12.2 13.5L15.4 26.8L20 17.2L24.6 26.8L27.8 13.5"
          stroke="#101112"
          strokeWidth="3.2"
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
      </svg>
    </span>
  );
}
