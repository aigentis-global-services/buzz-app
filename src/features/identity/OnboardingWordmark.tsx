import styles from "./IdentitySetup.module.css";

/** The Colmenis A1 lockup: color on light themes, reversed on dark ones. */
export function OnboardingWordmark() {
  return (
    <span className={styles.logoLayers} role="img" aria-label="Colmenis">
      <img
        className={styles.logoLight}
        src="/colmenis-lockup.svg"
        alt=""
        width="1361"
        height="399"
      />
      <img
        className={styles.logoDark}
        src="/colmenis-lockup-reversed.svg"
        alt=""
        width="1361"
        height="399"
      />
    </span>
  );
}
