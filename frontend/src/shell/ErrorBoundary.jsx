import { Component } from "react";
import { errorText } from "../api.js";
import { monoText } from "../styles.js";
import { c } from "../theme.js";
import { FullPageMessage } from "./pages.jsx";

// Last line of defense: if any component throws while rendering, show what
// happened instead of leaving a blank page.
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <FullPageMessage action="Reload" onAction={() => window.location.reload()}>
        <div>Something went wrong displaying this page.</div>
        <div style={monoText(12, c.textFaint, { maxWidth: 640, wordBreak: "break-word" })}>
          {errorText(this.state.error)}
        </div>
      </FullPageMessage>
    );
  }
}
