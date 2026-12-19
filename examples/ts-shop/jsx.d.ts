// Lets the editor type-check App.tsx without installing React.
declare namespace JSX {
  interface IntrinsicElements { [element: string]: Record<string, unknown> }
}
