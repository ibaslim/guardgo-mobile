import { Platform, type KeyboardTypeOptions, type TextInputProps } from 'react-native';

/**
 * Keyboard for phone number fields. The iOS phone pad has no return key, so "Next" could never move
 * on to the following field there; the numbers-and-punctuation keyboard has one.
 */
export const PHONE_KEYBOARD: KeyboardTypeOptions = Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'phone-pad';

/**
 * Spread on fields about someone other than the user (a secondary contact), so the phone doesn't
 * offer to fill in the user's own name, email or number.
 */
export const NO_AUTOFILL = { autoComplete: 'off', importantForAutofill: 'no' } as const satisfies TextInputProps;

/** Key of a form's non-field error: read it as `errors.root.server` (or `serverError` from useApiForm). */
export const FORM_SERVER_ERROR = 'server';

/** Shown when a submit fails without a message from the server. */
export const GENERIC_SUBMIT_ERROR = 'Something went wrong. Please try again.';
