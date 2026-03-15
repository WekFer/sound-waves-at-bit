/**
 * Lightweight Reed-Solomon(255, K) Implementation over GF(2^8).
 * Optimized for browser (no dependencies).
 */

class GenericGFPoly {
  constructor(private field: GenericGF, private coefficients: Int32Array) {
    if (coefficients.length > 1 && coefficients[0] === 0) {
      let firstNonZero = 1;
      while (firstNonZero < coefficients.length && coefficients[firstNonZero] === 0) {
        firstNonZero++;
      }
      if (firstNonZero === coefficients.length) {
        this.coefficients = new Int32Array([0]);
      } else {
        this.coefficients = new Int32Array(coefficients.length - firstNonZero);
        this.coefficients.set(coefficients.subarray(firstNonZero));
      }
    }
  }

  getCoefficients() { return this.coefficients; }
  getDegree() { return this.coefficients.length - 1; }
  isZero() { return this.coefficients[0] === 0; }
  getCoefficient(degree: number) { return this.coefficients[this.coefficients.length - 1 - degree]; }

  evaluateAt(a: number): number {
    if (a === 0) return this.getCoefficient(0);
    if (a === 1) {
      let result = 0;
      for (const coeff of this.coefficients) {
        result ^= coeff;
      }
      return result;
    }
    let result = this.coefficients[0];
    for (let i = 1; i < this.coefficients.length; i++) {
      result = this.field.addOrSubtract(this.field.multiply(a, result), this.coefficients[i]);
    }
    return result;
  }

  addOrSubtract(other: GenericGFPoly): GenericGFPoly {
    if (this.isZero()) return other;
    if (other.isZero()) return this;
    let smallerCoefficients = this.coefficients;
    let largerCoefficients = other.coefficients;
    if (smallerCoefficients.length > largerCoefficients.length) {
      [smallerCoefficients, largerCoefficients] = [largerCoefficients, smallerCoefficients];
    }
    const sumDiff = new Int32Array(largerCoefficients.length);
    const lengthDiff = largerCoefficients.length - smallerCoefficients.length;
    sumDiff.set(largerCoefficients.subarray(0, lengthDiff));
    for (let i = lengthDiff; i < largerCoefficients.length; i++) {
      sumDiff[i] = this.field.addOrSubtract(smallerCoefficients[i - lengthDiff], largerCoefficients[i]);
    }
    return new GenericGFPoly(this.field, sumDiff);
  }

  multiply(other: GenericGFPoly): GenericGFPoly {
    if (this.isZero() || other.isZero()) return this.field.getZero();
    const coefficients1 = this.coefficients;
    const coefficients2 = other.coefficients;
    const product = new Int32Array(coefficients1.length + coefficients2.length - 1);
    for (let i = 0; i < coefficients1.length; i++) {
      const coeff1 = coefficients1[i];
      for (let j = 0; j < coefficients2.length; j++) {
        product[i + j] = this.field.addOrSubtract(product[i + j], this.field.multiply(coeff1, coefficients2[j]));
      }
    }
    return new GenericGFPoly(this.field, product);
  }

  divide(other: GenericGFPoly): [GenericGFPoly, GenericGFPoly] {
    if (other.isZero()) throw new Error("Divide by zero");
    let quotient = this.field.getZero();
    let remainder: GenericGFPoly = this;
    const denominatorLeadingTerm = other.getCoefficient(other.getDegree());
    const inverseDenominatorLeadingTerm = this.field.inverse(denominatorLeadingTerm);
    while (remainder.getDegree() >= other.getDegree() && !remainder.isZero()) {
      const degreeDifference = remainder.getDegree() - other.getDegree();
      const scale = this.field.multiply(remainder.getCoefficient(remainder.getDegree()), inverseDenominatorLeadingTerm);
      const term = other.multiplyByMonomial(degreeDifference, scale);
      const iterationQuotient = this.field.buildMonomial(degreeDifference, scale);
      quotient = quotient.addOrSubtract(iterationQuotient);
      remainder = remainder.addOrSubtract(term);
    }
    return [quotient, remainder];
  }

  multiplyByMonomial(degree: number, coefficient: number): GenericGFPoly {
    if (degree < 0) throw new Error();
    if (coefficient === 0) return this.field.getZero();
    const size = this.coefficients.length;
    const product = new Int32Array(size + degree);
    for (let i = 0; i < size; i++) {
        product[i] = this.field.multiply(this.coefficients[i], coefficient);
    }
    return new GenericGFPoly(this.field, product);
  }
}

class GenericGF {
  public static readonly DATA_MATRIX_FIELD_256 = new GenericGF(0x012D, 256, 1); // x^8 + x^5 + x^3 + x^2 + 1
  public static readonly AZTEC_DATA_8 = GenericGF.DATA_MATRIX_FIELD_256;

  private readonly expTable: Int32Array;
  private readonly logTable: Int32Array;
  private readonly zero: GenericGFPoly;
  private readonly one: GenericGFPoly;

  constructor(primitive: number, size: number, b: number) {
    this.expTable = new Int32Array(size);
    this.logTable = new Int32Array(size);
    let x = 1;
    for (let i = 0; i < size; i++) {
      this.expTable[i] = x;
      x <<= 1;
      if (x >= size) {
        x ^= primitive;
        x &= size - 1;
      }
    }
    for (let i = 0; i < size - 1; i++) {
      this.logTable[this.expTable[i]] = i;
    }
    this.zero = new GenericGFPoly(this, new Int32Array([0]));
    this.one = new GenericGFPoly(this, new Int32Array([1]));
  }

  getZero() { return this.zero; }
  getOne() { return this.one; }

  buildMonomial(degree: number, coefficient: number): GenericGFPoly {
    if (degree < 0) throw new Error();
    if (coefficient === 0) return this.zero;
    const coefficients = new Int32Array(degree + 1);
    coefficients[0] = coefficient;
    return new GenericGFPoly(this, coefficients);
  }

  addOrSubtract(a: number, b: number): number { return a ^ b; }
  exp(a: number): number { return this.expTable[a]; }
  log(a: number): number {
    if (a === 0) throw new Error();
    return this.logTable[a];
  }
  inverse(a: number): number {
    if (a === 0) throw new Error();
    return this.expTable[255 - this.logTable[a]];
  }
  multiply(a: number, b: number): number {
    if (a === 0 || b === 0) return 0;
    return this.expTable[(this.logTable[a] + this.logTable[b]) % 255];
  }
}

export class ReedSolomonEncoder {
  private cachedGenerators: GenericGFPoly[] = [];

  constructor(private field: GenericGF = GenericGF.AZTEC_DATA_8) {
    this.cachedGenerators.push(new GenericGFPoly(field, new Int32Array([1])));
  }

  private getGenerator(degree: number): GenericGFPoly {
    if (degree >= this.cachedGenerators.length) {
      let lastGenerator = this.cachedGenerators[this.cachedGenerators.length - 1];
      for (let d = this.cachedGenerators.length; d <= degree; d++) {
        const nextGenerator = lastGenerator.multiply(new GenericGFPoly(this.field, new Int32Array([1, this.field.exp(d - 1)])));
        this.cachedGenerators.push(nextGenerator);
        lastGenerator = nextGenerator;
      }
    }
    return this.cachedGenerators[degree];
  }

  public encode(toEncode: Int32Array, ecBytes: number): void {
    if (ecBytes === 0) return;
    const dataBytes = toEncode.length - ecBytes;
    const infoCoefficients = new Int32Array(dataBytes);
    infoCoefficients.set(toEncode.subarray(0, dataBytes));
    const generator = this.getGenerator(ecBytes);
    const infoPoly = new GenericGFPoly(this.field, infoCoefficients);
    const [_, remainder] = infoPoly.multiplyByMonomial(ecBytes, 1).divide(generator);
    const coefficients = remainder.getCoefficients();
    const numZeroCoefficients = ecBytes - coefficients.length;
    for (let i = 0; i < numZeroCoefficients; i++) {
        toEncode[dataBytes + i] = 0;
    }
    toEncode.set(coefficients, dataBytes + numZeroCoefficients);
  }
}

export class ReedSolomonDecoder {
  constructor(private field: GenericGF = GenericGF.AZTEC_DATA_8) {}

  public decode(received: Int32Array, ecBytes: number): number {
    const poly = new GenericGFPoly(this.field, received);
    const syndromeCoefficients = new Int32Array(ecBytes);
    let noError = true;
    for (let i = 0; i < ecBytes; i++) {
      const evalResult = poly.evaluateAt(this.field.exp(i));
      syndromeCoefficients[syndromeCoefficients.length - 1 - i] = evalResult;
      if (evalResult !== 0) noError = false;
    }
    if (noError) return 0;

    const syndrome = new GenericGFPoly(this.field, syndromeCoefficients);
    const [sigma, omega] = this.runEuclideanAlgorithm(this.field.buildMonomial(ecBytes, 1), syndrome, ecBytes);
    const errorLocations = this.findErrorLocations(sigma);
    const errorMagnitudes = this.findErrorMagnitudes(omega, sigma, errorLocations);
    for (let i = 0; i < errorLocations.length; i++) {
      const position = received.length - 1 - this.field.log(errorLocations[i]);
      if (position < 0) throw new Error("Bad error location");
      received[position] = this.field.addOrSubtract(received[position], errorMagnitudes[i]);
    }
    return errorLocations.length;
  }

  private runEuclideanAlgorithm(a: GenericGFPoly, b: GenericGFPoly, R: number): [GenericGFPoly, GenericGFPoly] {
    if (a.getDegree() < b.getDegree()) [a, b] = [b, a];
    let rLast = a;
    let r = b;
    let tLast = this.field.getZero();
    let t = this.field.getOne();
    while (r.getDegree() >= R / 2) {
      let rLastLast = rLast;
      let tLastLast = tLast;
      rLast = r;
      tLast = t;
      if (rLast.isZero()) throw new Error("rLast is zero");
      r = rLastLast;
      let q = this.field.getZero();
      const denominatorLeadingTerm = rLast.getCoefficient(rLast.getDegree());
      const dltInverse = this.field.inverse(denominatorLeadingTerm);
      while (r.getDegree() >= rLast.getDegree() && !r.isZero()) {
        const degreeDiff = r.getDegree() - rLast.getDegree();
        const scale = this.field.multiply(r.getCoefficient(r.getDegree()), dltInverse);
        q = q.addOrSubtract(this.field.buildMonomial(degreeDiff, scale));
        r = r.addOrSubtract(rLast.multiplyByMonomial(degreeDiff, scale));
      }
      t = q.multiply(tLast).addOrSubtract(tLastLast);
    }
    const sigmaTildeAtZero = t.getCoefficient(0);
    if (sigmaTildeAtZero === 0) throw new Error("sigmaTildeAtZero is zero");
    const inverse = this.field.inverse(sigmaTildeAtZero);
    return [t.multiplyByMonomial(0, inverse), r.multiplyByMonomial(0, inverse)];
  }

  private findErrorLocations(errorLocator: GenericGFPoly): Int32Array {
    const numErrors = errorLocator.getDegree();
    const result = new Int32Array(numErrors);
    let e = 0;
    for (let i = 1; i < 256 && e < numErrors; i++) {
      if (errorLocator.evaluateAt(i) === 0) {
        result[e] = this.field.inverse(i);
        e++;
      }
    }
    if (e !== numErrors) throw new Error("Error count mismatch");
    return result;
  }

  private findErrorMagnitudes(errorEvaluator: GenericGFPoly, errorLocator: GenericGFPoly, errorLocations: Int32Array): Int32Array {
    const s = errorLocations.length;
    const result = new Int32Array(s);
    for (let i = 0; i < s; i++) {
      const xiInverse = this.field.inverse(errorLocations[i]);
      let denominator = 1;
      for (let j = 0; j < s; j++) {
        if (i !== j) {
          denominator = this.field.multiply(denominator, this.field.addOrSubtract(1, this.field.multiply(errorLocations[j], xiInverse)));
        }
      }
      result[i] = this.field.multiply(errorEvaluator.evaluateAt(xiInverse), this.field.inverse(denominator));
    }
    return result;
  }
}
